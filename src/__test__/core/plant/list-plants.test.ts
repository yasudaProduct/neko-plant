import { describe, expect, it, vi } from "vitest";
import type { Db } from "@/core/db";
import { listPlants } from "@/core/plant/list-plants";
import { coexistenceRow, plantRow, squish, type RawQuery } from "./plant-fixtures";

/**
 * listPlants が使う db。生の SQL は、文の中身で返す行を分ける
 * （当たる植物の数 / ページに載せる植物の ID / 共存実績の集計）
 */
function mockDb(options: { count?: number; ids?: number[]; rows?: unknown[]; coexistence?: unknown[] } = {}) {
    const $queryRaw = vi.fn((query: RawQuery) => {
        if (query.sql.includes("AS filtered")) {
            return Promise.resolve([{ count: BigInt(options.count ?? 0) }]);
        }
        if (query.sql.includes("LIMIT")) {
            return Promise.resolve((options.ids ?? []).map((id) => ({ id })));
        }
        return Promise.resolve(options.coexistence ?? []);
    });
    const findMany = vi.fn().mockResolvedValue(options.rows ?? []);
    const db = { $queryRaw, plants: { findMany } } as unknown as Db;

    /** ページに載せる植物の ID を選んだ SQL */
    const pageQuery = () => {
        const query = $queryRaw.mock.calls.map(([call]) => call).find((call) => call.sql.includes("LIMIT"));
        if (!query) {
            throw new Error("ページの植物を選ぶ SQL が呼ばれていない");
        }
        return { text: squish(query.sql), values: query.values };
    };

    return { db, $queryRaw, findMany, pageQuery };
}

describe("listPlants", () => {
    it("生の SQL が選んだ順に、共存実績といちばん新しい投稿の写真を付けて返す", async () => {
        const { db, findMany } = mockDb({
            count: 2,
            ids: [5, 6],
            rows: [plantRow(6, "モンステラ"), plantRow(5, "パキラ", "auth-1/10/1_a.jpg")],
            coexistence: [coexistenceRow(5, 3, 2)],
        });

        const result = await listPlants(db, {});

        expect(result).toEqual({
            plants: [
                { id: 5, name: "パキラ", mainImagePath: "auth-1/10/1_a.jpg", postCount: 3, catCount: 2 },
                // 投稿のない植物は、写真なし・共存実績 0
                { id: 6, name: "モンステラ", postCount: 0, catCount: 0 },
            ],
            totalCount: 2,
        });
        expect(findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { id: { in: [5, 6] } } }));
    });

    it("分類（学名・科・属・種）も返す", async () => {
        const { db } = mockDb({
            count: 1,
            ids: [5],
            rows: [plantRow(5, "パキラ", undefined, {
                scientific_name: "Pachira glabra",
                family: "アオイ科",
                genus: "パキラ属",
                species: "glabra",
            })],
        });

        const { plants } = await listPlants(db, {});

        expect(plants[0]).toMatchObject({
            scientificName: "Pachira glabra",
            family: "アオイ科",
            genus: "パキラ属",
            species: "glabra",
        });
    });

    it("当たる植物が無ければ、植物の中身と共存実績を読まない", async () => {
        const { db, $queryRaw, findMany } = mockDb({ count: 0, ids: [] });

        const result = await listPlants(db, { query: "存在しない植物" });

        expect(result).toEqual({ plants: [], totalCount: 0 });
        expect(findMany).not.toHaveBeenCalled();
        expect($queryRaw).toHaveBeenCalledTimes(2);
    });

    it("検索語は保存する名前と同じ正規化を掛けて、名前の部分一致（大文字・小文字は区別しない）で探す", async () => {
        const { db, pageQuery } = mockDb();

        await listPlants(db, { query: "　Ｍｏｎｓｔｅｒａ　" });

        expect(pageQuery().text).toContain("WHERE p.name ILIKE");
        expect(pageQuery().values[0]).toBe("%Monstera%");
    });

    it.each([
        ["空白だけ", "　 "],
        ["文字列でない", 123],
    ])("検索語が%sなら、名前で絞り込まない", async (_label, query) => {
        const { db, pageQuery } = mockDb();

        await listPlants(db, { query: query as string });

        expect(pageQuery().text).not.toContain("ILIKE");
    });

    it.each([
        ["既定（共存実績の順）", undefined, "ORDER BY COUNT(DISTINCT ppe.pet_id) DESC, COUNT(DISTINCT ppl.post_id) DESC, p.name ASC"],
        ["cats", "cats", "ORDER BY COUNT(DISTINCT ppe.pet_id) DESC, COUNT(DISTINCT ppl.post_id) DESC, p.name ASC"],
        ["posts", "posts", "ORDER BY COUNT(DISTINCT ppl.post_id) DESC, COUNT(DISTINCT ppe.pet_id) DESC, p.name ASC"],
        ["name", "name", "ORDER BY p.name ASC"],
        ["知らない値（名前の順）", "unknown", "ORDER BY p.name ASC"],
    ])("並び順: %s", async (_label, sortBy, orderBy) => {
        const { db, pageQuery } = mockDb();

        await listPlants(db, { sortBy: sortBy as "cats" | undefined });

        expect(pageQuery().text).toContain(orderBy);
    });

    it.each([
        ["proven（共存実績あり）", "proven", "HAVING COUNT(DISTINCT ppe.pet_id) > 0"],
        ["noinfo（情報なし）", "noinfo", "HAVING COUNT(DISTINCT ppe.pet_id) = 0"],
    ])("絞り込み: %s", async (_label, filter, having) => {
        const { db, $queryRaw, pageQuery } = mockDb();

        await listPlants(db, { filter: filter as "proven" });

        expect(pageQuery().text).toContain(having);
        // 総数も同じ条件で数える
        const countQuery = $queryRaw.mock.calls.map(([call]) => call).find((call) => call.sql.includes("AS filtered"));
        expect(squish(countQuery?.sql ?? "")).toContain(having);
    });

    it.each([
        ["既定（全て）", undefined],
        ["all", "all"],
        ["知らない値", "unknown"],
    ])("絞り込み: %sなら HAVING を付けない", async (_label, filter) => {
        const { db, pageQuery } = mockDb();

        await listPlants(db, { filter: filter as "all" | undefined });

        expect(pageQuery().text).not.toContain("HAVING");
    });

    it.each([
        ["3ページ目・9件", { page: 3, pageSize: 9 }, [9, 18]],
        ["件数は上限 200 に丸める", { page: 1, pageSize: 1000 }, [200, 0]],
        ["0 以下は 1 にする", { page: -1, pageSize: 0 }, [1, 0]],
        ["数でないページは 1、件数は既定の 12", { page: Number.NaN, pageSize: Number.NaN }, [12, 0]],
        ["省くと 1ページ目・12件", {}, [12, 0]],
    ])("ページング: %s", async (_label, paging, [limit, offset]) => {
        const { db, pageQuery } = mockDb();

        await listPlants(db, paging);

        expect(pageQuery().text).toMatch(/LIMIT \? OFFSET \?$/);
        expect(pageQuery().values.slice(-2)).toEqual([limit, offset]);
    });
});

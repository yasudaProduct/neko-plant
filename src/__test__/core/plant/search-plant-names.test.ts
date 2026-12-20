import { describe, expect, it, vi } from "vitest";
import type { Db } from "@/core/db";
import { searchPlantNames } from "@/core/plant/search-plant-names";

function mockDb(rows: unknown[] = []) {
    const findMany = vi.fn().mockResolvedValue(rows);
    const db = { plants: { findMany } } as unknown as Db;
    return { db, findMany };
}

describe("searchPlantNames", () => {
    it("名前の部分一致で探し、ID と名前を返す（最大20件）", async () => {
        const { db, findMany } = mockDb([{ id: 1, name: "パキラ" }]);

        const result = await searchPlantNames(db, { query: "パキ" });

        expect(result).toEqual([{ id: 1, name: "パキラ" }]);
        expect(findMany).toHaveBeenCalledWith({
            where: { name: { contains: "パキ", mode: "insensitive" } },
            select: { id: true, name: true },
            take: 20,
        });
    });

    it("大文字小文字を区別せず、正規化した語で探す", async () => {
        const { db, findMany } = mockDb();

        // 'monstera' で 'Monstera' が引けないと新規登録に進んで一意違反になる
        await searchPlantNames(db, { query: "　ｍｏｎｓｔｅｒａ　" });

        expect(findMany).toHaveBeenCalledWith(expect.objectContaining({
            where: { name: { contains: "monstera", mode: "insensitive" } },
        }));
    });

    it.each([
        ["空", ""],
        ["空白だけ", "　 "],
        ["文字列でない", 123],
    ])("語が%sなら、全件を返さずに空を返す（DB に問い合わせない）", async (_label, query) => {
        const { db, findMany } = mockDb([{ id: 1, name: "パキラ" }]);

        await expect(searchPlantNames(db, { query: query as string })).resolves.toEqual([]);
        expect(findMany).not.toHaveBeenCalled();
    });
});

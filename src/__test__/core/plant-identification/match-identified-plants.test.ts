import { describe, expect, it, vi } from "vitest";
import type { Db } from "@/core/db";
import { matchIdentifiedPlants } from "@/core/plant-identification/match-identified-plants";

type RawQuery = { sql: string; values: unknown[] };

/**
 * 既にある植物を正規化キーで引く db（core/plant/plant-name-query.ts の findPlantsByNameKeys）。
 * rows は DB が返す行（name_key は正規化キー）
 */
function mockDb(rows: { id: number; name: string; name_key: string }[] = []) {
    const $queryRaw = vi.fn<(query: RawQuery) => Promise<unknown[]>>().mockResolvedValue(rows);
    const db = { $queryRaw } as unknown as Db;
    /** 照合に使った正規化キー（SQL の in (...) に渡った値） */
    const lookedUpKeys = () => $queryRaw.mock.calls[0][0].values;
    return { db, $queryRaw, lookedUpKeys };
}

describe("matchIdentifiedPlants", () => {
    it("名前を正規化し、既にある植物と正規化キー（大文字小文字を区別しない）で突き合わせる", async () => {
        const { db, lookedUpKeys } = mockDb([
            { id: 10, name: "パキラ", name_key: "パキラ" },
            { id: 11, name: "Monstera", name_key: "monstera" },
        ]);

        const result = await matchIdentifiedPlants(db, {
            candidates: [
                { name: " パキラ ", confidence: 0.9 },
                // AI は 'monstera' と返すが、DB には 'Monstera' で登録されている
                { name: "monstera", confidence: 0.8 },
                { name: "テスト新規植物", confidence: 0.5 },
            ],
        });

        expect(result).toEqual([
            { name: "パキラ", confidence: 0.9, matchedPlant: { id: 10, name: "パキラ" } },
            { name: "monstera", confidence: 0.8, matchedPlant: { id: 11, name: "Monstera" } },
            // 当たらなければ matchedPlant は無い（画面では「新規」になる）
            { name: "テスト新規植物", confidence: 0.5, matchedPlant: undefined },
        ]);
        expect(lookedUpKeys()).toEqual(["パキラ", "monstera", "テスト新規植物"]);
    });

    it("AI の名前が大文字を含んでも、正規化キーで当てる（名前は AI のものを正規化して返す）", async () => {
        const { db, lookedUpKeys } = mockDb([{ id: 12, name: "ficus umbellata", name_key: "ficus umbellata" }]);

        const result = await matchIdentifiedPlants(db, {
            candidates: [{ name: "Ficus  Umbellata", confidence: 0.7 }],
        });

        expect(result).toEqual([
            { name: "Ficus Umbellata", confidence: 0.7, matchedPlant: { id: 12, name: "ficus umbellata" } },
        ]);
        expect(lookedUpKeys()).toEqual(["ficus umbellata"]);
    });

    it("正規化キーで重複を除く（先勝ち。大文字小文字・全角半角・空白だけが違うものも1つにする）", async () => {
        const { db } = mockDb();

        const result = await matchIdentifiedPlants(db, {
            candidates: [
                { name: "Monstera", confidence: 0.9 },
                { name: "　ｍｏｎｓｔｅｒａ ", confidence: 0.4 },
                { name: "パキラ", confidence: 0.8 },
                { name: " パキラ ", confidence: 0.7 },
            ],
        });

        expect(result.map(({ name, confidence }) => ({ name, confidence }))).toEqual([
            { name: "Monstera", confidence: 0.9 },
            { name: "パキラ", confidence: 0.8 },
        ]);
    });

    it("confidence は 0〜1 に収め、数でなければ（NaN も）undefined にする", async () => {
        const { db } = mockDb();

        const result = await matchIdentifiedPlants(db, {
            candidates: [
                { name: "A", confidence: 1.5 },
                { name: "B", confidence: -0.2 },
                { name: "C", confidence: "0.9" },
                { name: "D" },
                { name: "E", confidence: Number.NaN },
            ],
        });

        expect(result.map((candidate) => candidate.confidence)).toEqual([1, 0, undefined, undefined, undefined]);
    });

    it("confidence が無限大（JSON の 1e999 など）なら、今までどおり 0〜1 に丸める", async () => {
        const { db } = mockDb();

        const result = await matchIdentifiedPlants(db, {
            candidates: JSON.parse('[{"name":"A","confidence":1e999},{"name":"B","confidence":-1e999}]'),
        });

        expect(result.map((candidate) => candidate.confidence)).toEqual([1, 0]);
    });

    it("形のおかしい候補（オブジェクトでない、名前が文字列でない）は、その候補だけ捨てる", async () => {
        const { db } = mockDb();

        const result = await matchIdentifiedPlants(db, {
            candidates: [
                null,
                123,
                "パキラ",
                ["パキラ"],
                { name: 123, confidence: 0.9 },
                { name: null },
                { confidence: 0.9 },
                { name: "モンステラ", confidence: 0.5 },
            ],
        });

        expect(result).toEqual([{ name: "モンステラ", confidence: 0.5, matchedPlant: undefined }]);
    });

    it("正規化して空になる名前は捨てる", async () => {
        const { db, $queryRaw } = mockDb();

        await expect(
            matchIdentifiedPlants(db, { candidates: [{ name: "" }, { name: "　 \n" }] }),
        ).resolves.toEqual([]);
        expect($queryRaw).not.toHaveBeenCalled();
    });

    it("重複を除いたあと、先頭から5件に絞ってから既にある植物を引く", async () => {
        const { db, lookedUpKeys } = mockDb();

        const result = await matchIdentifiedPlants(db, {
            candidates: ["A", "a", "B", "C", "D", "E", "F", "G"].map((name) => ({ name })),
        });

        expect(result.map((candidate) => candidate.name)).toEqual(["A", "B", "C", "D", "E"]);
        expect(lookedUpKeys()).toEqual(["a", "b", "c", "d", "e"]);
    });

    it("候補が無ければ DB に問い合わせない", async () => {
        const { db, $queryRaw } = mockDb();

        await expect(matchIdentifiedPlants(db, { candidates: [] })).resolves.toEqual([]);
        expect($queryRaw).not.toHaveBeenCalled();
    });

    it("DB の失敗は throw する（呼び出し側が通知する）", async () => {
        const { db, $queryRaw } = mockDb();
        $queryRaw.mockRejectedValueOnce(new Error("db down"));

        await expect(matchIdentifiedPlants(db, { candidates: [{ name: "パキラ" }] })).rejects.toThrow("db down");
    });
});

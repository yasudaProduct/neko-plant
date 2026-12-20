import { describe, expect, it, vi } from "vitest";
import type { Db } from "@/core/db";
import { getPlant } from "@/core/plant/get-plant";
import { coexistenceRow, plantRow } from "./plant-fixtures";

function mockDb(rows: unknown[], coexistence: unknown[] = []) {
    const findMany = vi.fn().mockResolvedValue(rows);
    const $queryRaw = vi.fn().mockResolvedValue(coexistence);
    const db = { plants: { findMany }, $queryRaw } as unknown as Db;
    return { db, findMany, $queryRaw };
}

describe("getPlant", () => {
    it("植物と共存実績と、いちばん新しい投稿の写真を返す", async () => {
        const { db, findMany } = mockDb(
            [plantRow(5, "パキラ", "auth-1/10/1_a.jpg", { family: "アオイ科" })],
            [coexistenceRow(5, 4, 3)],
        );

        const plant = await getPlant(db, { plantId: 5 });

        expect(plant).toEqual({
            id: 5,
            name: "パキラ",
            family: "アオイ科",
            mainImagePath: "auth-1/10/1_a.jpg",
            postCount: 4,
            catCount: 3,
        });
        expect(findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { id: { in: [5] } } }));
    });

    it("植物が無ければ null", async () => {
        const { db } = mockDb([]);

        await expect(getPlant(db, { plantId: 999 })).resolves.toBeNull();
    });

    // そのまま DB に渡すと、生の SQL（共存実績の集計）が DB の例外になり、ページが 500 になっていた
    it.each([1.5, 0, -1, 2_147_483_648, Number.NaN, "5"])("ID として正しくない値（%s）なら、DB に問い合わせずに null", async (plantId) => {
        const { db, findMany, $queryRaw } = mockDb([plantRow(5, "パキラ")]);

        await expect(getPlant(db, { plantId: plantId as number })).resolves.toBeNull();
        expect(findMany).not.toHaveBeenCalled();
        expect($queryRaw).not.toHaveBeenCalled();
    });
});

import { describe, expect, it, vi } from "vitest";
import { countCoexistence } from "@/core/coexistence/count-coexistence";
import type { Db } from "@/core/db";

function mockDb(rows: unknown[]) {
    const $queryRaw = vi.fn().mockResolvedValue(rows);
    const db = { $queryRaw } as unknown as Db;
    return { db, $queryRaw };
}

describe("countCoexistence", () => {
    it("植物ごとの投稿数とユニークな猫の数を Map で返す (bigint は number にする)", async () => {
        const { db } = mockDb([
            { plant_id: 5, post_count: BigInt(12), cat_count: BigInt(7) },
            { plant_id: 8, post_count: BigInt(1), cat_count: BigInt(0) },
        ]);

        const result = await countCoexistence(db, [5, 8, 9]);

        expect(result).toEqual(new Map([
            [5, { postCount: 12, catCount: 7 }],
            [8, { postCount: 1, catCount: 0 }],
        ]));
        // 投稿のない植物は入らない (呼び出し側で 0 として扱う)
        expect(result.has(9)).toBe(false);
    });

    it("猫の数は pet_id を重複なしで数える (同じ猫の投稿で水増しされない)", async () => {
        const { db, $queryRaw } = mockDb([]);

        await countCoexistence(db, [5]);

        const query = $queryRaw.mock.calls[0][0];
        expect(query.sql).toContain("COUNT(DISTINCT ppe.pet_id)");
        expect(query.sql).toContain("COUNT(DISTINCT ppl.post_id)");
    });

    it("植物の ID は重複を除いて、1回の問い合わせで数える", async () => {
        const { db, $queryRaw } = mockDb([]);

        await countCoexistence(db, [5, 8, 5]);

        expect($queryRaw).toHaveBeenCalledTimes(1);
        expect($queryRaw.mock.calls[0][0].values).toEqual([5, 8]);
    });

    it("植物が無ければ DB に問い合わせない", async () => {
        const { db, $queryRaw } = mockDb([]);

        await expect(countCoexistence(db, [])).resolves.toEqual(new Map());
        expect($queryRaw).not.toHaveBeenCalled();
    });
});

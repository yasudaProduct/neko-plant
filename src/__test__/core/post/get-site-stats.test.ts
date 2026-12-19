import { describe, expect, it, vi } from "vitest";
import type { Db } from "@/core/db";
import { getSiteStats } from "@/core/post/get-site-stats";

function mockDb({ postCount = 30, catRows = [{ cat_count: BigInt(9) }], plantCount = 15 }: {
    postCount?: number;
    catRows?: unknown[];
    plantCount?: number;
} = {}) {
    const mocks = {
        posts: { count: vi.fn().mockResolvedValue(postCount) },
        plants: { count: vi.fn().mockResolvedValue(plantCount) },
        $queryRaw: vi.fn().mockResolvedValue(catRows),
    };
    return { db: mocks as unknown as Db, mocks };
}

describe("getSiteStats", () => {
    it("投稿数・投稿に写っている猫の数・植物の数を返す (bigint は number にする)", async () => {
        const { db } = mockDb();

        await expect(getSiteStats(db)).resolves.toEqual({ postCount: 30, catCount: 9, plantCount: 15 });
    });

    it("猫の数は pet_id を重複なしで数える", async () => {
        const { db, mocks } = mockDb();

        await getSiteStats(db);

        expect(mocks.$queryRaw.mock.calls[0][0].sql).toContain("COUNT(DISTINCT pet_id)");
    });

    it("集計の行が無ければ猫の数は 0 にする", async () => {
        const { db } = mockDb({ postCount: 0, catRows: [], plantCount: 0 });

        await expect(getSiteStats(db)).resolves.toEqual({ postCount: 0, catCount: 0, plantCount: 0 });
    });
});

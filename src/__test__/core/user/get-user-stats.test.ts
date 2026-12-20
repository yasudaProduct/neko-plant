import { describe, expect, it, vi } from "vitest";
import type { Db } from "@/core/db";
import { getUserStats } from "@/core/user/get-user-stats";

function mockDb({ postCount = 4, petCount = 2, plantRows = [{ plant_id: 5 }, { plant_id: 6 }, { plant_id: 7 }] }: {
    postCount?: number;
    petCount?: number;
    plantRows?: unknown[];
} = {}) {
    const mocks = {
        posts: { count: vi.fn().mockResolvedValue(postCount) },
        pets: { count: vi.fn().mockResolvedValue(petCount) },
        post_plants: { findMany: vi.fn().mockResolvedValue(plantRows) },
    };
    return { db: mocks as unknown as Db, mocks };
}

describe("getUserStats", () => {
    it("ユーザーの投稿の数・猫の数・投稿に付けた植物の数を返す", async () => {
        const { db, mocks } = mockDb();

        await expect(getUserStats(db, { userId: 7 })).resolves.toEqual({ postCount: 4, petCount: 2, plantCount: 3 });

        expect(mocks.posts.count).toHaveBeenCalledWith({ where: { user_id: 7 } });
        expect(mocks.pets.count).toHaveBeenCalledWith({ where: { user_id: 7 } });
        // 植物は、そのユーザーの投稿に付いたものを重複なしで数える
        expect(mocks.post_plants.findMany).toHaveBeenCalledWith({
            where: { posts: { user_id: 7 } },
            distinct: ["plant_id"],
            select: { plant_id: true },
        });
    });

    it("投稿も猫もなければ 0 を返す", async () => {
        const { db } = mockDb({ postCount: 0, petCount: 0, plantRows: [] });

        await expect(getUserStats(db, { userId: 7 })).resolves.toEqual({ postCount: 0, petCount: 0, plantCount: 0 });
    });

    it.each([0, -1, 1.5, 2147483648, Number.NaN])("ID として正しくない値 (%s) なら、DB に問い合わせずに 0 を返す", async (userId) => {
        const { db, mocks } = mockDb();

        await expect(getUserStats(db, { userId })).resolves.toEqual({ postCount: 0, petCount: 0, plantCount: 0 });
        expect(mocks.posts.count).not.toHaveBeenCalled();
        expect(mocks.pets.count).not.toHaveBeenCalled();
        expect(mocks.post_plants.findMany).not.toHaveBeenCalled();
    });
});

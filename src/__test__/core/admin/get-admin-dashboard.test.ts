import { describe, expect, it } from "vitest";
import { getAdminDashboard, RECENT_POST_COUNT } from "@/core/admin/get-admin-dashboard";
import { actor, authRequired, expectNoDataAccess, forbidden, mockAdminDb, userRow } from "./admin-fixtures";

describe("getAdminDashboard", () => {
    it("ユーザー・植物・投稿・いいねの数と、最近の投稿を返す", async () => {
        const { db } = mockAdminDb({
            counts: { users: 3, plants: 13, posts: 4, likes: 2 },
            posts: [
                {
                    id: 4,
                    comment: "窓際で",
                    created_at: new Date("2026-12-19T00:00:00Z"),
                    users: { name: "テストユーザー" },
                    post_plants: [{ plants: { name: "パキラ" } }, { plants: { name: "モンステラ" } }],
                },
                {
                    id: 3,
                    comment: null,
                    created_at: new Date("2026-12-18T00:00:00Z"),
                    users: { name: "さくら" },
                    post_plants: [],
                },
            ],
        });

        const result = await getAdminDashboard(db, actor);

        expect(result).toEqual({
            ok: true,
            value: {
                userCount: 3,
                plantCount: 13,
                postCount: 4,
                likeCount: 2,
                recentPosts: [
                    {
                        id: 4,
                        plantNames: ["パキラ", "モンステラ"],
                        userName: "テストユーザー",
                        comment: "窓際で",
                        createdAt: new Date("2026-12-19T00:00:00Z"),
                    },
                    {
                        id: 3,
                        plantNames: [],
                        userName: "さくら",
                        comment: null,
                        createdAt: new Date("2026-12-18T00:00:00Z"),
                    },
                ],
            },
        });
    });

    it("最近の投稿は新しい順に5件まで、植物はタグを付けた順で読み、画面で使う列だけを読む", async () => {
        const { db, mocks } = mockAdminDb();

        await getAdminDashboard(db, actor);

        expect(RECENT_POST_COUNT).toBe(5);
        expect(mocks.posts.findMany).toHaveBeenCalledWith({
            take: 5,
            orderBy: { created_at: "desc" },
            select: {
                id: true,
                comment: true,
                created_at: true,
                users: { select: { name: true } },
                post_plants: {
                    select: { plants: { select: { name: true } } },
                    orderBy: { id: "asc" },
                },
            },
        });
        // 数は絞らずに全体を数える
        for (const count of [mocks.public_users.count, mocks.plants.count, mocks.posts.count, mocks.post_likes.count]) {
            expect(count).toHaveBeenCalledWith();
        }
    });

    it("管理者でなければ FORBIDDEN で、数も投稿も読まない", async () => {
        const { db, mocks } = mockAdminDb({ me: userRow });

        await expect(getAdminDashboard(db, actor)).resolves.toEqual(forbidden);
        expectNoDataAccess(mocks);
    });

    it("ログインしたユーザーの行が無ければ AUTH_REQUIRED で、何も読まない", async () => {
        const { db, mocks } = mockAdminDb({ me: null });

        await expect(getAdminDashboard(db, actor)).resolves.toEqual(authRequired);
        expectNoDataAccess(mocks);
    });
});

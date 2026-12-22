import { describe, expect, it } from "vitest";
import { listUsers } from "@/core/admin/list-users";
import { actor, authRequired, expectNoDataAccess, forbidden, mockAdminDb, moderatorRow } from "./admin-fixtures";

/** DB から読んだユーザーの行（数の集計つき） */
function userRecord(overrides: Record<string, unknown> = {}) {
    return {
        id: 2,
        name: "さくら",
        alias_id: "sakura",
        image: "auth-2/profile_1.jpg",
        role: "moderator",
        created_at: new Date("2026-12-20T00:00:00Z"),
        _count: { posts: 1, post_likes: 3, pets: 2 },
        ...overrides,
    };
}

describe("listUsers", () => {
    it("ユーザーを画面に渡す形で返す（画像は Storage の中のパスのまま）", async () => {
        const { db } = mockAdminDb({ users: [userRecord()] });

        const result = await listUsers(db, actor);

        expect(result).toEqual({
            ok: true,
            value: [
                {
                    id: 2,
                    name: "さくら",
                    aliasId: "sakura",
                    imagePath: "auth-2/profile_1.jpg",
                    role: "moderator",
                    createdAt: new Date("2026-12-20T00:00:00Z"),
                    postCount: 1,
                    likeCount: 3,
                    petCount: 2,
                },
            ],
        });
    });

    it("権限が空なら一般ユーザー（user）、画像が空なら null にする", async () => {
        const { db } = mockAdminDb({
            users: [userRecord({ role: null, image: null }), userRecord({ id: 3, role: "", image: "" })],
        });

        const result = await listUsers(db, actor);

        expect(result.ok && result.value.map((user) => [user.id, user.role, user.imagePath])).toEqual([
            [2, "user", null],
            [3, "user", null],
        ]);
    });

    it("新しく登録した順に全件を読み、画面で使う列と数だけを読む", async () => {
        const { db, mocks } = mockAdminDb();

        await expect(listUsers(db, actor)).resolves.toEqual({ ok: true, value: [] });
        expect(mocks.public_users.findMany).toHaveBeenCalledWith({
            orderBy: { created_at: "desc" },
            select: {
                id: true,
                name: true,
                alias_id: true,
                image: true,
                role: true,
                created_at: true,
                _count: { select: { posts: true, post_likes: true, pets: true } },
            },
        });
    });

    it("管理者でなければ（モデレーターも）FORBIDDEN で、一覧を読まない", async () => {
        const { db, mocks } = mockAdminDb({ me: moderatorRow });

        await expect(listUsers(db, actor)).resolves.toEqual(forbidden);
        expectNoDataAccess(mocks);
    });

    it("ログインしたユーザーの行が無ければ AUTH_REQUIRED で、一覧を読まない", async () => {
        const { db, mocks } = mockAdminDb({ me: null });

        await expect(listUsers(db, actor)).resolves.toEqual(authRequired);
        expectNoDataAccess(mocks);
    });
});

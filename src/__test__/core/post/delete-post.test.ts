import { describe, expect, it, vi } from "vitest";
import type { Db } from "@/core/db";
import { deletePost } from "@/core/post/delete-post";
import { ErrorCode } from "@/core/result";
import { actor, me } from "./post-fixtures";

/** 消す前に読む投稿の行 */
function postRow(overrides: Record<string, unknown> = {}) {
    return {
        id: 10,
        user_id: 1,
        comment: "テスト投稿",
        created_at: new Date("2026-07-01T00:00:00Z"),
        post_images: [
            { id: 501, post_id: 10, image_url: "auth-1/10/1_a.jpg", order: 0 },
            { id: 502, post_id: 10, image_url: "auth-1/10/2_b.jpg", order: 1 },
        ],
        post_plants: [{ plant_id: 5 }, { plant_id: 8 }],
        users: { alias_id: "neko_lover" },
        ...overrides,
    };
}

function mockDb(options: { user?: unknown; row?: unknown } = {}) {
    const mocks = {
        public_users: {
            findUnique: vi.fn().mockResolvedValue("user" in options ? options.user : me),
        },
        posts: {
            findUnique: vi.fn().mockResolvedValue("row" in options ? options.row : postRow()),
            delete: vi.fn().mockResolvedValue({}),
        },
    };
    return { db: mocks as unknown as Db, mocks };
}

const notFound = { ok: false, error: { code: ErrorCode.NOT_FOUND, message: "投稿が見つかりません。" } };

describe("deletePost", () => {
    it("自分の投稿を消し、Storage から消す画像のパスと、再検証に使う値を返す", async () => {
        const { db, mocks } = mockDb();

        const result = await deletePost(db, actor, { postId: 10 });

        expect(result).toEqual({
            ok: true,
            value: { imagePaths: ["auth-1/10/1_a.jpg", "auth-1/10/2_b.jpg"], plantIds: [5, 8], aliasId: "neko_lover" },
        });
        expect(mocks.posts.findUnique).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 10 } }));
        expect(mocks.posts.delete).toHaveBeenCalledWith({ where: { id: 10 } });
    });

    it("管理者は他人の投稿も消せる (返す alias_id は投稿した人のもの)", async () => {
        const { db, mocks } = mockDb({
            user: { ...me, role: "admin" },
            row: postRow({ user_id: 2, users: { alias_id: "other_user" } }),
        });

        const result = await deletePost(db, actor, { postId: 10 });

        expect(result.ok && result.value.aliasId).toBe("other_user");
        expect(mocks.posts.delete).toHaveBeenCalledWith({ where: { id: 10 } });
    });

    it("他人の投稿は、無いのと同じ NOT_FOUND にして消さない", async () => {
        const { db, mocks } = mockDb({ row: postRow({ user_id: 2, users: { alias_id: "other_user" } }) });

        const result = await deletePost(db, actor, { postId: 10 });

        expect(result).toEqual(notFound);
        expect(mocks.posts.delete).not.toHaveBeenCalled();
    });

    it("投稿が無ければ NOT_FOUND", async () => {
        const { db, mocks } = mockDb({ row: null });

        const result = await deletePost(db, actor, { postId: 999 });

        expect(result).toEqual(notFound);
        expect(mocks.posts.delete).not.toHaveBeenCalled();
    });

    it.each([10.5, 0, -1, Number.NaN, 2 ** 31])("ID として正しくない値 (%s) は、DB に問い合わせずに NOT_FOUND", async (postId) => {
        const { db, mocks } = mockDb();

        const result = await deletePost(db, actor, { postId });

        expect(result).toEqual(notFound);
        expect(mocks.posts.findUnique).not.toHaveBeenCalled();
        expect(mocks.posts.delete).not.toHaveBeenCalled();
    });

    it("public.users の行が無ければ AUTH_REQUIRED", async () => {
        const { db, mocks } = mockDb({ user: null });

        const result = await deletePost(db, actor, { postId: 10 });

        expect(result).toEqual({ ok: false, error: { code: ErrorCode.AUTH_REQUIRED, message: "ユーザーが見つかりません。" } });
        expect(mocks.posts.findUnique).not.toHaveBeenCalled();
    });
});

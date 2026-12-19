import { describe, expect, it, vi } from "vitest";
import type { Db } from "@/core/db";
import { togglePostLike } from "@/core/post/toggle-post-like";
import { ErrorCode } from "@/core/result";
import { actor, me } from "./post-fixtures";

type MockOptions = {
    /** public.users の行。省略すると me */
    user?: unknown;
    /** posts.findUnique の結果。省略すると投稿 10 */
    post?: unknown;
    /** 自分のいいねの行。省略すると、まだいいねしていない */
    like?: unknown;
    /** 切り替えたあとのいいねの数 */
    likeCount?: number;
};

function mockDb(options: MockOptions = {}) {
    const mocks = {
        public_users: {
            findUnique: vi.fn().mockResolvedValue("user" in options ? options.user : me),
        },
        posts: {
            findUnique: vi.fn().mockResolvedValue("post" in options ? options.post : { id: 10, user_id: 2 }),
        },
        post_likes: {
            findUnique: vi.fn().mockResolvedValue(options.like ?? null),
            create: vi.fn().mockResolvedValue({}),
            delete: vi.fn().mockResolvedValue({}),
            count: vi.fn().mockResolvedValue(options.likeCount ?? 0),
        },
    };
    return { db: mocks as unknown as Db, mocks };
}

const notFound = { ok: false, error: { code: ErrorCode.NOT_FOUND, message: "投稿が見つかりません。" } };

describe("togglePostLike", () => {
    it("まだいいねしていなければ、いいねを付けて、付けたあとの数を返す", async () => {
        const { db, mocks } = mockDb({ likeCount: 3 });

        const result = await togglePostLike(db, actor, { postId: 10 });

        expect(result).toEqual({ ok: true, value: { liked: true, likeCount: 3 } });
        expect(mocks.post_likes.findUnique).toHaveBeenCalledWith({
            where: { post_id_user_id: { post_id: 10, user_id: 1 } },
        });
        expect(mocks.post_likes.create).toHaveBeenCalledWith({ data: { post_id: 10, user_id: 1 } });
        expect(mocks.post_likes.delete).not.toHaveBeenCalled();
        expect(mocks.post_likes.count).toHaveBeenCalledWith({ where: { post_id: 10 } });
    });

    it("いいね済みなら、いいねを外して、外したあとの数を返す", async () => {
        const { db, mocks } = mockDb({ like: { id: 55, post_id: 10, user_id: 1 }, likeCount: 2 });

        const result = await togglePostLike(db, actor, { postId: 10 });

        expect(result).toEqual({ ok: true, value: { liked: false, likeCount: 2 } });
        expect(mocks.post_likes.delete).toHaveBeenCalledWith({ where: { id: 55 } });
        expect(mocks.post_likes.create).not.toHaveBeenCalled();
    });

    it("投稿が無ければ NOT_FOUND", async () => {
        const { db, mocks } = mockDb({ post: null });

        const result = await togglePostLike(db, actor, { postId: 999 });

        expect(result).toEqual(notFound);
        expect(mocks.post_likes.findUnique).not.toHaveBeenCalled();
    });

    it.each([10.5, 0, -1, Number.NaN, 2 ** 31])("ID として正しくない値 (%s) は、DB に問い合わせずに NOT_FOUND", async (postId) => {
        const { db, mocks } = mockDb();

        const result = await togglePostLike(db, actor, { postId });

        expect(result).toEqual(notFound);
        expect(mocks.posts.findUnique).not.toHaveBeenCalled();
        expect(mocks.post_likes.findUnique).not.toHaveBeenCalled();
    });

    it("public.users の行が無ければ AUTH_REQUIRED", async () => {
        const { db, mocks } = mockDb({ user: null });

        const result = await togglePostLike(db, actor, { postId: 10 });

        expect(result).toEqual({ ok: false, error: { code: ErrorCode.AUTH_REQUIRED, message: "ユーザーが見つかりません。" } });
        expect(mocks.posts.findUnique).not.toHaveBeenCalled();
    });
});

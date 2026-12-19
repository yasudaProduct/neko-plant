import { describe, expect, it } from "vitest";
import { getPost } from "@/core/post/get-post";
import { actor, mockDb, postData, postRow } from "./post-fixtures";

describe("getPost", () => {
    it("投稿を1件、core の形にして返す", async () => {
        const { db, mocks } = mockDb();

        const result = await getPost(db, actor, { postId: 10 });

        expect(result).toEqual(postData);
        expect(mocks.posts.findUnique).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 10 } }));
        expect(mocks.posts.findUnique.mock.calls[0][0].select.post_likes.where).toEqual({ user_id: 1 });
    });

    it("写っている植物の共存実績を数える", async () => {
        const { db, mocks } = mockDb({
            row: postRow({ post_plants: [{ plants: { id: 5, name: "パキラ" } }, { plants: { id: 8, name: "モンステラ" } }] }),
            coexistence: [{ plant_id: 8, post_count: BigInt(3), cat_count: BigInt(2) }],
        });

        const result = await getPost(db, actor, { postId: 10 });

        expect(mocks.$queryRaw.mock.calls[0][0].values).toEqual([5, 8]);
        expect(result?.plants).toEqual([
            { id: 5, name: "パキラ", catCount: 0 },
            { id: 8, name: "モンステラ", catCount: 2 },
        ]);
    });

    it("未ログインなら、いいね済みと自分の投稿を false にする", async () => {
        const { db, mocks } = mockDb({ row: postRow({ post_likes: [] }) });

        const result = await getPost(db, null, { postId: 10 });

        expect(mocks.public_users.findUnique).not.toHaveBeenCalled();
        expect(mocks.posts.findUnique.mock.calls[0][0].select.post_likes.where).toEqual({ user_id: -1 });
        expect(result).toMatchObject({ likedByMe: false, isMine: false });
    });

    it("投稿が無ければ null を返す (共存実績は数えない)", async () => {
        const { db, mocks } = mockDb({ row: null });

        await expect(getPost(db, actor, { postId: 999 })).resolves.toBeNull();
        expect(mocks.$queryRaw).not.toHaveBeenCalled();
    });

    it.each([1.5, 0, -1, Number.NaN, 2 ** 31])("ID として正しくない値 (%s) なら、DB に問い合わせずに null を返す", async (postId) => {
        const { db, mocks } = mockDb();

        await expect(getPost(db, actor, { postId })).resolves.toBeNull();
        expect(mocks.posts.findUnique).not.toHaveBeenCalled();
        expect(mocks.public_users.findUnique).not.toHaveBeenCalled();
    });
});

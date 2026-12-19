import type { Actor } from "../actor";
import type { Db } from "../db";
import { isId } from "../id";
import { ErrorCode, fail, ok, type CoreResult } from "../result";
import { findMe } from "../user/find-me";

export type TogglePostLikeInput = {
    postId: number;
};

export type PostLikeState = {
    /** 切り替えたあと、いいねしているか */
    liked: boolean;
    /** 切り替えたあとの、投稿のいいねの数 */
    likeCount: number;
};

/**
 * 投稿へのいいねを切り替える（いいねしていなければ付け、していれば外す）。
 * 投稿が無いときと、ID として正しくない値のときは NOT_FOUND
 */
export async function togglePostLike(db: Db, actor: Actor, input: TogglePostLikeInput): Promise<CoreResult<PostLikeState>> {
    const me = await findMe(db, actor);
    if (!me) {
        return fail(ErrorCode.AUTH_REQUIRED, "ユーザーが見つかりません。");
    }

    const post = isId(input.postId)
        ? await db.posts.findUnique({
            where: { id: input.postId },
        })
        : null;

    if (!post) {
        return fail(ErrorCode.NOT_FOUND, "投稿が見つかりません。");
    }

    const existing = await db.post_likes.findUnique({
        where: {
            post_id_user_id: {
                post_id: input.postId,
                user_id: me.id,
            },
        },
    });

    if (existing) {
        await db.post_likes.delete({
            where: { id: existing.id },
        });
    } else {
        await db.post_likes.create({
            data: {
                post_id: input.postId,
                user_id: me.id,
            },
        });
    }

    const likeCount = await db.post_likes.count({
        where: { post_id: input.postId },
    });

    return ok({ liked: !existing, likeCount });
}

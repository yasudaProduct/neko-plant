import type { Actor } from "../actor";
import type { Db } from "../db";
import { isId } from "../id";
import { ErrorCode, fail, ok, type CoreResult } from "../result";
import { findMe } from "../user/find-me";

export type DeletePostInput = {
    postId: number;
};

export type DeletedPost = {
    /** 投稿の画像の Storage の中のパス。core は外部のサービスを呼ばないので、Storage からは呼び出し側が消す */
    imagePaths: string[];
    /** 投稿に付いていた植物。web は植物のページを再検証する */
    plantIds: number[];
    /** 投稿したユーザーの alias_id（管理者が消したときは、消した人ではなく投稿した人）。web はプロフィールのページを再検証する */
    aliasId: string;
};

/**
 * 投稿を消す。消せるのは投稿した本人と管理者だけ。
 * 他人の投稿は、無いのと同じ NOT_FOUND にする（存在を明かさない）。ID として正しくない値のときも NOT_FOUND
 */
export async function deletePost(db: Db, actor: Actor, input: DeletePostInput): Promise<CoreResult<DeletedPost>> {
    const me = await findMe(db, actor);
    if (!me) {
        return fail(ErrorCode.AUTH_REQUIRED, "ユーザーが見つかりません。");
    }

    const post = isId(input.postId)
        ? await db.posts.findUnique({
            where: { id: input.postId },
            include: {
                post_images: true,
                post_plants: { select: { plant_id: true } },
                users: { select: { alias_id: true } },
            },
        })
        : null;

    if (!post || (post.user_id !== me.id && !me.isAdmin)) {
        return fail(ErrorCode.NOT_FOUND, "投稿が見つかりません。");
    }

    await db.posts.delete({
        where: { id: input.postId },
    });

    return ok({
        imagePaths: post.post_images.map((image) => image.image_url),
        plantIds: post.post_plants.map((postPlant) => postPlant.plant_id),
        aliasId: post.users.alias_id,
    });
}

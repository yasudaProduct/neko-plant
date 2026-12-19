import type { Actor } from "../actor";
import { countCoexistence } from "../coexistence/count-coexistence";
import type { Db } from "../db";
import { isId } from "../id";
import { findMe } from "../user/find-me";
import { plantIdsOf, postSelect, toPostData } from "./post-data";
import type { PostData } from "./types";

export type GetPostInput = {
    postId: number;
};

/**
 * 投稿を1件返す。無ければ null（ID として正しくない値のときも null）。
 * ログインは要らない。actor は、いいね済みかと自分の投稿かの判定にだけ使う
 */
export async function getPost(db: Db, actor: Actor | null, input: GetPostInput): Promise<PostData | null> {
    if (!isId(input.postId)) {
        return null;
    }

    const me = await findMe(db, actor);
    const myUserId = me?.id ?? null;

    const row = await db.posts.findUnique({
        where: { id: input.postId },
        select: postSelect(myUserId),
    });

    if (!row) {
        return null;
    }

    const coexistence = await countCoexistence(db, plantIdsOf([row]));

    return toPostData(row, myUserId, coexistence);
}

import type { Prisma } from "../../generated/prisma/client";
import type { Actor } from "../actor";
import { countCoexistence } from "../coexistence/count-coexistence";
import type { Db } from "../db";
import { isId } from "../id";
import { clampPage, clampPageSize, clampSearchQuery, DEFAULT_PAGE_SIZE } from "../pagination";
import { findMe } from "../user/find-me";
import { plantIdsOf, postSelect, toPostData } from "./post-data";
import type { PostData } from "./types";

export type ListPostsInput = {
    /** この植物が写っている投稿だけにする */
    plantId?: number;
    /** このユーザー（public.users.id）の投稿だけにする */
    userId?: number;
    /** 植物名かコメントにこの語を含む投稿だけにする（大文字・小文字は区別しない） */
    query?: string;
    /** この猫種の猫が写っている投稿だけにする */
    nekoSpeciesId?: number;
    /** 1 から数える。正しくない値は 1 にする */
    page?: number;
    /** 1ページの件数。1〜MAX_PAGE_SIZE に丸める（既定は DEFAULT_PAGE_SIZE） */
    pageSize?: number;
};

export type PostList = {
    posts: PostData[];
    /** 絞り込みに当たる投稿の総数（ページングに使う） */
    totalCount: number;
};

/**
 * 投稿を新しい順に返す（フィード、植物ごと・ユーザーごとの投稿、検索）。
 * 条件を複数指定したら、すべてに当たる投稿だけを返す。
 * ログインは要らない。actor は、いいね済みかと自分の投稿かの判定にだけ使う
 */
export async function listPosts(db: Db, actor: Actor | null, input: ListPostsInput): Promise<PostList> {
    // 公開の読み取りなので、外から届く page / pageSize / query を必ず丸める (DoS・DB例外対策)
    const page = clampPage(input.page ?? 1);
    const pageSize = clampPageSize(input.pageSize ?? DEFAULT_PAGE_SIZE);
    const query = clampSearchQuery(input.query);

    // ID として正しくない値で絞り込まれたら、どの投稿にも当たらない。DB に問い合わせずに空を返す
    const filterIds = [input.plantId, input.userId, input.nekoSpeciesId];
    if (filterIds.some((id) => id != null && !isId(id))) {
        return { posts: [], totalCount: 0 };
    }

    const conditions: Prisma.postsWhereInput[] = [];

    if (input.plantId != null) {
        conditions.push({ post_plants: { some: { plant_id: input.plantId } } });
    }

    if (input.userId != null) {
        conditions.push({ user_id: input.userId });
    }

    if (query !== "") {
        conditions.push({
            OR: [
                { comment: { contains: query, mode: "insensitive" } },
                { post_plants: { some: { plants: { name: { contains: query, mode: "insensitive" } } } } },
            ],
        });
    }

    if (input.nekoSpeciesId != null) {
        conditions.push({ post_pets: { some: { pets: { neko_id: input.nekoSpeciesId } } } });
    }

    const where: Prisma.postsWhereInput = conditions.length > 0 ? { AND: conditions } : {};

    const me = await findMe(db, actor);
    const myUserId = me?.id ?? null;

    const [totalCount, rows] = await Promise.all([
        db.posts.count({ where }),
        db.posts.findMany({
            where,
            select: postSelect(myUserId),
            orderBy: { created_at: "desc" },
            skip: (page - 1) * pageSize,
            take: pageSize,
        }),
    ]);

    const coexistence = await countCoexistence(db, plantIdsOf(rows));

    return {
        posts: rows.map((row) => toPostData(row, myUserId, coexistence)),
        totalCount,
    };
}

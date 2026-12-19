// 投稿の一覧（list-posts.ts）と詳細（get-post.ts）で共通の、投稿の読み方と変換
import type { Prisma } from "../../generated/prisma/client";
import type { PlantCoexistence } from "../coexistence/count-coexistence";
import type { PostData } from "./types";

/** 未ログインのときに、いいねの絞り込みに使う user_id。どの行にも当たらない */
const NO_USER_ID = -1;

/** 投稿を読むときの select。myUserId は、いいね済みかの判定に使う（未ログインは null） */
export function postSelect(myUserId: number | null) {
    return {
        id: true,
        comment: true,
        created_at: true,
        users: {
            select: { id: true, alias_id: true, name: true, image: true },
        },
        post_plants: {
            select: { plants: { select: { id: true, name: true } } },
            orderBy: { id: "asc" },
        },
        post_pets: {
            select: {
                pets: {
                    select: {
                        id: true,
                        name: true,
                        image: true,
                        neko: { select: { id: true, name: true } },
                    },
                },
            },
            orderBy: { id: "asc" },
        },
        post_images: {
            select: { image_url: true },
            orderBy: { order: "asc" },
        },
        post_likes: {
            where: { user_id: myUserId ?? NO_USER_ID },
            select: { id: true },
        },
        _count: {
            select: { post_likes: true },
        },
    } satisfies Prisma.postsSelect;
}

type PostRow = Prisma.postsGetPayload<{ select: ReturnType<typeof postSelect> }>;

/** 投稿に写っている植物の ID（重複なし）。共存実績をまとめて数えるのに使う */
export function plantIdsOf(rows: PostRow[]): number[] {
    return [...new Set(rows.flatMap((row) => row.post_plants.map((postPlant) => postPlant.plants.id)))];
}

/** DB の行を core の投稿の形に変える。coexistence は countCoexistence() の結果 */
export function toPostData(
    row: PostRow,
    myUserId: number | null,
    coexistence: Map<number, PlantCoexistence>,
): PostData {
    return {
        id: row.id,
        comment: row.comment ?? undefined,
        createdAt: row.created_at,
        imagePaths: row.post_images.map((image) => image.image_url),
        plants: row.post_plants.map(({ plants }) => ({
            id: plants.id,
            name: plants.name,
            catCount: coexistence.get(plants.id)?.catCount ?? 0,
        })),
        pets: row.post_pets.map(({ pets }) => ({
            id: pets.id,
            name: pets.name,
            // 空文字も「画像なし」として扱う（今までの表示と同じ）
            imagePath: pets.image || undefined,
            neko: pets.neko ?? undefined,
        })),
        user: {
            aliasId: row.users.alias_id,
            name: row.users.name,
            imagePath: row.users.image || undefined,
        },
        likeCount: row._count.post_likes,
        likedByMe: row.post_likes.length > 0,
        isMine: myUserId !== null && row.users.id === myUserId,
    };
}

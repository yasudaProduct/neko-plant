import { Prisma } from "../../generated/prisma/client";
import type { Db } from "../db";
import { isId } from "../id";
import type { UserPlantCollectionItemData } from "./types";

export type ListUserPlantCollectionInput = {
    /** public.users.id */
    userId: number;
};

/**
 * 投稿から集計した、ユーザーの植物コレクション（「一緒に暮らしている植物」）を返す。ログインは要らない。
 * そのユーザーの投稿に付けた植物ごとに、投稿の数・写っている猫の数（重複なし）・いちばん新しい投稿の写真をまとめる。
 * 並びは、いちばん新しい投稿の新しい順。ID として正しくない値のときは、DB に問い合わせずに空にする
 */
export async function listUserPlantCollection(
    db: Db,
    input: ListUserPlantCollectionInput,
): Promise<UserPlantCollectionItemData[]> {
    if (!isId(input.userId)) {
        return [];
    }

    const userId = input.userId;

    const grouped = await db.$queryRaw<{ plant_id: number, post_count: bigint, cat_count: bigint, latest: Date }[]>(Prisma.sql`
        SELECT ppl.plant_id,
               COUNT(DISTINCT ppl.post_id) AS post_count,
               COUNT(DISTINCT ppe.pet_id) AS cat_count,
               MAX(po.created_at) AS latest
        FROM post_plants ppl
        JOIN posts po ON po.id = ppl.post_id
        LEFT JOIN post_pets ppe ON ppe.post_id = ppl.post_id
        WHERE po.user_id = ${userId}
        GROUP BY ppl.plant_id
        ORDER BY latest DESC
    `);

    if (grouped.length === 0) {
        return [];
    }

    const plantIds = grouped.map((group) => Number(group.plant_id));

    // 植物の名前と、植物ごとのいちばん新しい投稿（このユーザーの投稿だけ）の1枚目の写真
    const plants = await db.plants.findMany({
        where: {
            id: { in: plantIds },
        },
        select: {
            id: true,
            name: true,
            post_plants: {
                where: { posts: { user_id: userId } },
                orderBy: { posts: { created_at: "desc" } },
                take: 1,
                select: {
                    posts: {
                        select: {
                            post_images: {
                                orderBy: { order: "asc" },
                                take: 1,
                                select: { image_url: true },
                            },
                        },
                    },
                },
            },
        },
    });

    const plantsMap = new Map(plants.map((plant) => [plant.id, plant]));

    return grouped.map((group) => {
        const plant = plantsMap.get(Number(group.plant_id));
        const latestImage = plant?.post_plants[0]?.posts.post_images[0]?.image_url;

        return {
            plantId: Number(group.plant_id),
            plantName: plant?.name ?? "",
            // 空文字も「画像なし」として扱う（今までの表示と同じ）
            mainImagePath: latestImage || undefined,
            postCount: Number(group.post_count),
            catCount: Number(group.cat_count),
            latestPostAt: group.latest ?? new Date(0),
        };
    });
}

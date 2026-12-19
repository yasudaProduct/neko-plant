import { Prisma } from "../../generated/prisma/client";
import type { Db } from "../db";

/** 植物ごとの共存実績 */
export type PlantCoexistence = {
    /** 投稿数 */
    postCount: number;
    /** 投稿に写っているユニークな猫の数 */
    catCount: number;
};

/**
 * 植物ごとの共存実績（投稿数・ユニークな猫の数）をまとめて数える。
 * 投稿のない植物は Map に入らないので、呼び出し側で 0 として扱う。
 *
 * 猫の数は post_plants と post_pets を結合した pet_id を重複なしで数える。
 * 同じ猫で何度投稿しても増えないので、実績が水増しされない（doc/03-architecture/data-model.md）
 */
export async function countCoexistence(db: Db, plantIds: number[]): Promise<Map<number, PlantCoexistence>> {
    const ids = [...new Set(plantIds)];

    if (ids.length === 0) {
        return new Map();
    }

    const rows = await db.$queryRaw<{ plant_id: number; post_count: bigint; cat_count: bigint }[]>(Prisma.sql`
        SELECT ppl.plant_id, COUNT(DISTINCT ppl.post_id) AS post_count, COUNT(DISTINCT ppe.pet_id) AS cat_count
        FROM post_plants ppl
        LEFT JOIN post_pets ppe ON ppe.post_id = ppl.post_id
        WHERE ppl.plant_id IN (${Prisma.join(ids)})
        GROUP BY ppl.plant_id
    `);

    return new Map(rows.map((row) => [
        Number(row.plant_id),
        { postCount: Number(row.post_count), catCount: Number(row.cat_count) },
    ]));
}

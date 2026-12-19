import { Prisma } from "../../generated/prisma/client";
import type { Db } from "../db";

/** サイト全体の集計 (ヒーロー・図鑑ヘッダー用) */
export type SiteStats = {
    postCount: number;
    /** 投稿に写っているユニークな猫の数 */
    catCount: number;
    plantCount: number;
};

/** サイト全体の集計 (投稿数・観測された猫数・収録植物数) を返す */
export async function getSiteStats(db: Db): Promise<SiteStats> {
    const [postCount, catRows, plantCount] = await Promise.all([
        db.posts.count(),
        db.$queryRaw<{ cat_count: bigint }[]>(Prisma.sql`
            SELECT COUNT(DISTINCT pet_id) AS cat_count FROM post_pets
        `),
        db.plants.count(),
    ]);

    return {
        postCount,
        catCount: catRows[0] ? Number(catRows[0].cat_count) : 0,
        plantCount,
    };
}

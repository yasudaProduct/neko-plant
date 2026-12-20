import type { Db } from "../db";
import { isId } from "../id";
import type { UserStats } from "./types";

export type GetUserStatsInput = {
    /** public.users.id */
    userId: number;
};

/**
 * プロフィールに出す集計（投稿の数・猫の数・投稿に付けた植物の数）を返す。ログインは要らない。
 * ユーザーが無いときは、どれも 0。ID として正しくない値のときも、DB に問い合わせずに 0 にする
 */
export async function getUserStats(db: Db, input: GetUserStatsInput): Promise<UserStats> {
    if (!isId(input.userId)) {
        return { postCount: 0, petCount: 0, plantCount: 0 };
    }

    const [postCount, petCount, plantRows] = await Promise.all([
        db.posts.count({
            where: { user_id: input.userId },
        }),
        db.pets.count({
            where: { user_id: input.userId },
        }),
        db.post_plants.findMany({
            where: { posts: { user_id: input.userId } },
            distinct: ["plant_id"],
            select: { plant_id: true },
        }),
    ]);

    return { postCount, petCount, plantCount: plantRows.length };
}

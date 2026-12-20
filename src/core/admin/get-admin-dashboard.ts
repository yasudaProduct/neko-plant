import type { Actor } from "../actor";
import type { Db } from "../db";
import { ok, type CoreResult } from "../result";
import { requireAdmin } from "./require-admin";

/** ダッシュボードの「最近の投稿」に出す件数 */
export const RECENT_POST_COUNT = 5;

/** ダッシュボードに出す最近の投稿 */
export type AdminRecentPost = {
    id: number;
    /** 投稿に付けた植物の名前（タグを付けた順。投稿の画面と同じ並び） */
    plantNames: string[];
    /** 投稿者の名前 */
    userName: string;
    comment: string | null;
    createdAt: Date;
};

export type AdminDashboard = {
    userCount: number;
    plantCount: number;
    postCount: number;
    likeCount: number;
    /** 新しい順に RECENT_POST_COUNT 件まで */
    recentPosts: AdminRecentPost[];
};

/**
 * 管理画面のダッシュボード（ユーザー・植物・投稿・いいねの数と、最近の投稿）。管理者だけが読める。
 * 読み取りだが、管理者でなければ FORBIDDEN を返すので CoreResult にしている（API が 403 と 404 を分けられるように。
 * doc/03-architecture/core.md の「戻り値」）
 */
export async function getAdminDashboard(db: Db, actor: Actor): Promise<CoreResult<AdminDashboard>> {
    const admin = await requireAdmin(db, actor);
    if (!admin.ok) {
        return admin;
    }

    const [userCount, plantCount, postCount, likeCount, posts] = await Promise.all([
        db.public_users.count(),
        db.plants.count(),
        db.posts.count(),
        db.post_likes.count(),
        db.posts.findMany({
            take: RECENT_POST_COUNT,
            orderBy: { created_at: "desc" },
            select: {
                id: true,
                comment: true,
                created_at: true,
                users: { select: { name: true } },
                post_plants: {
                    select: { plants: { select: { name: true } } },
                    orderBy: { id: "asc" },
                },
            },
        }),
    ]);

    return ok({
        userCount,
        plantCount,
        postCount,
        likeCount,
        recentPosts: posts.map((post) => ({
            id: post.id,
            plantNames: post.post_plants.map((postPlant) => postPlant.plants.name),
            userName: post.users.name,
            comment: post.comment,
            createdAt: post.created_at,
        })),
    });
}

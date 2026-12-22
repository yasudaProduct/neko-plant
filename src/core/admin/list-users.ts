import type { Actor } from "../actor";
import type { Db } from "../db";
import { ok, type CoreResult } from "../result";
import { requireAdmin } from "./require-admin";
import { DEFAULT_ROLE } from "./roles";

/** 管理画面のユーザー一覧の1人分 */
export type AdminUser = {
    id: number;
    name: string;
    aliasId: string;
    /** プロフィール画像の Storage の中のパス。公開 URL は呼び出し側で組み立てる（core は環境変数を読まないため） */
    imagePath: string | null;
    /** 権限。DB の値が空なら一般ユーザー（DEFAULT_ROLE） */
    role: string;
    createdAt: Date;
    postCount: number;
    likeCount: number;
    petCount: number;
};

/**
 * 管理画面のユーザー一覧（新しく登録した順）。管理者だけが読める。管理者でなければ FORBIDDEN。
 * 全件を返す（ページに分けない。今までどおり）
 */
export async function listUsers(db: Db, actor: Actor): Promise<CoreResult<AdminUser[]>> {
    const admin = await requireAdmin(db, actor);
    if (!admin.ok) {
        return admin;
    }

    const users = await db.public_users.findMany({
        orderBy: { created_at: "desc" },
        select: {
            id: true,
            name: true,
            alias_id: true,
            image: true,
            role: true,
            created_at: true,
            _count: {
                select: { posts: true, post_likes: true, pets: true },
            },
        },
    });

    return ok(
        users.map((user) => ({
            id: user.id,
            name: user.name,
            aliasId: user.alias_id,
            imagePath: user.image || null,
            role: user.role || DEFAULT_ROLE,
            createdAt: user.created_at,
            postCount: user._count.posts,
            likeCount: user._count.post_likes,
            petCount: user._count.pets,
        })),
    );
}

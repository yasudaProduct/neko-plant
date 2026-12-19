import type { Actor } from "../actor";
import type { Db } from "../db";

/** ログインしたユーザーの public.users の行のうち、core の中で使う分 */
export type Me = {
    /** public.users.id（投稿や猫の user_id） */
    id: number;
    authId: string;
    aliasId: string;
    /** 管理者か。ロールは JWT のクレームではなく DB から読む（変更をすぐに効かせるため） */
    isAdmin: boolean;
};

/**
 * actor に当たる public.users の行を引く。未ログイン、または行が無ければ null。
 * public.users は auth.users のトリガーで作られるので、ふつうは行がある
 */
export async function findMe(db: Db, actor: Actor | null): Promise<Me | null> {
    if (!actor) {
        return null;
    }

    const user = await db.public_users.findUnique({
        where: { auth_id: actor.authId },
        select: { id: true, auth_id: true, alias_id: true, role: true },
    });

    if (!user) {
        return null;
    }

    return {
        id: user.id,
        authId: user.auth_id,
        aliasId: user.alias_id,
        isAdmin: user.role === "admin",
    };
}

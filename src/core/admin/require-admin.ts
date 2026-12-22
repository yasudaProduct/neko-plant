import type { Actor } from "../actor";
import type { Db } from "../db";
import { ErrorCode, fail, ok, type CoreResult } from "../result";
import { findMe, type Me } from "../user/find-me";

/** 管理者でないときのメッセージ */
export const ADMIN_REQUIRED = "管理者権限が必要です。";

/**
 * ログインしたユーザーが管理者かを確かめる。管理画面の読み書きは、どれも最初にこれを通す。
 * public.users の行が無ければ AUTH_REQUIRED、管理者でなければ FORBIDDEN。
 * ロールは JWT のクレームではなく DB から読む（findMe）。
 * /admin はミドルウェアとレイアウトでも止めているが、Prisma は RLS をバイパスするので、ここでの確認が実質の防壁
 */
export async function requireAdmin(db: Db, actor: Actor): Promise<CoreResult<Me>> {
    const me = await findMe(db, actor);
    if (!me) {
        return fail(ErrorCode.AUTH_REQUIRED, "ユーザーが見つかりません。");
    }

    if (!me.isAdmin) {
        return fail(ErrorCode.FORBIDDEN, ADMIN_REQUIRED);
    }

    return ok(me);
}

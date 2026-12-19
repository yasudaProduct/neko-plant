// Server Actions から core を呼ぶときの橋渡し（doc/03-architecture/core.md）。
// "use server" は付けない。付けると、ここの関数がクライアントから直接呼べるエンドポイントになる
import type { Actor } from "@/core/actor";
import type { CoreError } from "@/core/result";
import { createClient } from "@/lib/supabase/server";
import type { ActionResult } from "@/types/common";

/**
 * ログインしたユーザーを core に渡す形で返す。未ログインなら null。
 * getUser() は Supabase Auth に問い合わせて JWT を検証する（getSession() は検証しないので使わない）
 */
export async function getActor(): Promise<Actor | null> {
    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();

    return user ? { authId: user.id } : null;
}

/**
 * core が返した業務上のエラーを、Server Action の戻り値（ActionResult の失敗）に変える。
 * コードとメッセージはそのまま使う。core のメッセージは web とアプリで同じ文言にするため
 */
export function toActionResult<D = undefined>(
    error: CoreError<D>,
): Extract<ActionResult<D>, { success: false }> {
    return error.data === undefined
        ? { success: false, code: error.code, message: error.message }
        : { success: false, code: error.code, message: error.message, data: error.data };
}

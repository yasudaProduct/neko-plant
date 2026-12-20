"use server";

import { createClient as createClientAdmin } from "@supabase/supabase-js";
import { revalidatePath } from "next/cache";
import { collectAccountImages } from "@/core/user/collect-account-images";
import { getActor } from "@/lib/core-adapter";
import { getPrisma } from "@/lib/prisma";
import { reportError } from "@/lib/report-error";
import { ActionErrorCode, type ActionResult } from "@/types/common";

/**
 * 退会する。Auth のユーザーを消すと、public.users・投稿・猫などの行はカスケードで消える。
 * 消す画像のパスは、行が消える前に core（collectAccountImages）で集める。
 * Auth のユーザーと Storage の画像は、service_role のクライアントでここから消す（core は外部サービスを呼ばない）
 */
export async function deleteUser(): Promise<ActionResult> {
    try {
        const actor = await getActor();
        if (!actor) {
            return { success: false, code: ActionErrorCode.AUTH_REQUIRED, message: "ログインが必要です。" };
        }

        const images = await collectAccountImages(getPrisma(), actor);

        const supabaseAdmin = createClientAdmin(
            process.env.NEXT_PUBLIC_SUPABASE_URL!,
            process.env.SUPABASE_SERVICE_ROLE_KEY!,
        );

        // ユーザーアカウントの削除 (public.users・投稿・猫等はカスケード削除される)
        const { error: userError } = await supabaseAdmin.auth.admin.deleteUser(actor.authId);
        if (userError) {
            reportError(userError, { scope: "deleteAccount.authUser" });
            return {
                success: false,
                code: ActionErrorCode.INTERNAL_SERVER_ERROR,
                message: "アカウントの削除に失敗しました。",
            };
        }

        // ストレージ上の画像を削除 (アカウント削除自体は完了しているため、失敗は通知だけにする)
        const removals: [string, string[]][] = [
            ["posts", images.postImagePaths],
            ["user_pets", images.petImagePaths],
            ["user_profiles", images.profileImagePath ? [images.profileImagePath] : []],
        ];
        for (const [bucket, paths] of removals) {
            if (paths.length === 0) continue;
            const { error } = await supabaseAdmin.storage.from(bucket).remove(paths);
            if (error) {
                reportError(error, { scope: "deleteAccount.storage", bucket, pathCount: paths.length });
            }
        }

        revalidatePath("/");
        return { success: true, message: "アカウントを削除しました。" };
    } catch (error) {
        reportError(error, { scope: "deleteAccount" });
        return {
            success: false,
            code: ActionErrorCode.INTERNAL_SERVER_ERROR,
            message: "アカウントの削除に失敗しました。",
        };
    }
}

"use server";

import { revalidatePath } from "next/cache";
import { updateUserRole as updateUserRoleCore } from "@/core/admin/update-user-role";
import { getActor, toActionResult } from "@/lib/core-adapter";
import { getPrisma } from "@/lib/prisma";
import { reportError } from "@/lib/report-error";
import { ActionErrorCode, type ActionResult } from "@/types/common";

// 中身は core（src/core/admin/）にある。管理者かどうかも core が DB から読んで確かめる。
// /admin はミドルウェアとレイアウトでも止めているが、Server Action はクライアントから直接呼べるので、それに頼らない
// （doc/04-operations/admin.md）

/** ユーザーの権限を変える（管理者だけ） */
export async function updateUserRole(userId: number, role: string): Promise<ActionResult> {
  try {
    const actor = await getActor();
    if (!actor) {
      return {
        success: false,
        code: ActionErrorCode.AUTH_REQUIRED,
        message: "ログインが必要です。",
      };
    }

    const result = await updateUserRoleCore(getPrisma(), actor, { userId, role });
    if (!result.ok) {
      return toActionResult(result.error);
    }

    revalidatePath("/admin/users");

    return { success: true, message: "権限を変更しました。" };
  } catch (error) {
    reportError(error, { scope: "updateUserRole", userId });
    return {
      success: false,
      code: ActionErrorCode.INTERNAL_SERVER_ERROR,
      message: "権限の変更に失敗しました。",
    };
  }
}

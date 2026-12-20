import { z } from "zod";
import type { Actor } from "../actor";
import type { Db } from "../db";
import { isId } from "../id";
import { ErrorCode, fail, ok, type CoreResult } from "../result";
import { parseInput } from "../validation";
import { requireAdmin } from "./require-admin";
import { USER_ROLES } from "./roles";

/** 権限を変える相手が見つからないときのメッセージ */
export const TARGET_USER_NOT_FOUND = "対象のユーザーが見つかりません。";

export const updateUserRoleInput = z.object({
    userId: z.number(),
    role: z.enum(USER_ROLES, "権限の指定が不正です。"),
});

/** 権限は画面の選択肢から文字列で届くので、string で受け取って中で確かめる */
export type UpdateUserRoleInput = {
    userId: number;
    role: string;
};

/**
 * ユーザーの権限を変える。管理者だけができる（ほかは FORBIDDEN）。
 * 権限は USER_ROLES のどれか（ほかは VALIDATION_ERROR）。
 * 相手が無ければ NOT_FOUND。ID として正しくない値のときも、DB に問い合わせずに NOT_FOUND。
 * 管理者が自分の権限を変えることは止めない（今までどおり。自分を外すと、DB を直すまで管理画面に入れなくなる）
 */
export async function updateUserRole(db: Db, actor: Actor, input: UpdateUserRoleInput): Promise<CoreResult> {
    const admin = await requireAdmin(db, actor);
    if (!admin.ok) {
        return admin;
    }

    const parsed = parseInput(updateUserRoleInput, input);
    if (!parsed.ok) {
        return parsed;
    }

    const { userId, role } = parsed.value;
    if (!isId(userId)) {
        return fail(ErrorCode.NOT_FOUND, TARGET_USER_NOT_FOUND);
    }

    // 相手が無ければ0件になる（update は例外を投げるので使わない）
    const { count } = await db.public_users.updateMany({
        where: { id: userId },
        data: { role },
    });
    if (count === 0) {
        return fail(ErrorCode.NOT_FOUND, TARGET_USER_NOT_FOUND);
    }

    return ok();
}

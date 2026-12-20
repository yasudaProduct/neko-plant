import type { Actor } from "../actor";
import type { Db } from "../db";
import { profileSelect, toUserProfileData } from "./profile-data";
import type { UserProfileData } from "./types";

export type GetUserProfileInput = {
    aliasId: string;
};

/**
 * alias_id（プロフィールの URL の `/{aliasId}`）でユーザーのプロフィールを返す。無ければ null。
 * ログインは要らない。actor は、見ているユーザー自身のプロフィールか（isSelf）の判定にだけ使う。
 * alias_id は、大文字小文字を区別して完全に一致するものを引く（今の URL の扱いのまま）
 */
export async function getUserProfile(
    db: Db,
    actor: Actor | null,
    input: GetUserProfileInput,
): Promise<UserProfileData | null> {
    // 文字列でない値（画面からは送られない）は、DB に問い合わせずに無いものとして扱う
    if (typeof input.aliasId !== "string") {
        return null;
    }

    const row = await db.public_users.findFirst({
        where: { alias_id: input.aliasId },
        select: profileSelect,
    });

    if (!row) {
        return null;
    }

    return toUserProfileData(row, actor !== null && actor.authId === row.auth_id);
}

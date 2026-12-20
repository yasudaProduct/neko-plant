import type { Actor } from "../actor";
import type { Db } from "../db";
import { profileSelect, toUserProfileData } from "./profile-data";
import type { UserProfileData } from "./types";

/**
 * ログインしたユーザーのプロフィールを返す（設定の画面やヘッダーに出す）。
 * public.users の行が無ければ null（行は auth.users のトリガーで作られるので、ふつうはある）
 */
export async function getMyProfile(db: Db, actor: Actor): Promise<UserProfileData | null> {
    const row = await db.public_users.findUnique({
        where: { auth_id: actor.authId },
        select: profileSelect,
    });

    return row ? toUserProfileData(row, true) : null;
}

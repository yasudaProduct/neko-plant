// 公開のプロフィール（get-user-profile.ts）と自分のプロフィール（get-my-profile.ts）で共通の、ユーザーの読み方と変換
import type { Prisma } from "../../generated/prisma/client";
import type { UserProfileData } from "./types";

/** プロフィールを読むときの select。auth_id は本人かの判定にだけ使い、戻り値には含めない */
export const profileSelect = {
    id: true,
    auth_id: true,
    alias_id: true,
    name: true,
    image: true,
    bio: true,
} satisfies Prisma.public_usersSelect;

type ProfileRow = Prisma.public_usersGetPayload<{ select: typeof profileSelect }>;

/** DB の行をプロフィールの形に変える */
export function toUserProfileData(row: ProfileRow, isSelf: boolean): UserProfileData {
    return {
        id: row.id,
        aliasId: row.alias_id,
        name: row.name,
        // 空文字も「画像なし」として扱う（今までの表示と同じ）
        imagePath: row.image || undefined,
        bio: row.bio ?? undefined,
        isSelf,
    };
}

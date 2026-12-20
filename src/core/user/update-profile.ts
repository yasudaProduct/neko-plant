import { z } from "zod";
import { Prisma } from "../../generated/prisma/client";
import type { Actor } from "../actor";
import type { Db } from "../db";
import { ErrorCode, fail, ok, type CoreResult } from "../result";
import { parseInput } from "../validation";
import { findMe } from "./find-me";
import {
    ALIAS_ID_PATTERN,
    MAX_ALIAS_ID_LENGTH,
    MAX_USER_BIO_LENGTH,
    MAX_USER_NAME_LENGTH,
    RESERVED_ALIAS_IDS,
} from "./limits";

const NAME_REQUIRED = "ユーザー名は必須です。";
const ALIAS_ID_REQUIRED = "ユーザーIDは必須です。";
const ALIAS_ID_TAKEN = "このユーザーIDは既に使用されています。";

// 文言はプロフィールの設定の画面（src/app/settings/profile/AccountPageContent.tsx）の入力欄と同じにする
export const updateProfileInput = z.object({
    name: z
        .string(NAME_REQUIRED)
        .min(1, NAME_REQUIRED)
        .max(MAX_USER_NAME_LENGTH, `ユーザー名は${MAX_USER_NAME_LENGTH}文字以内で入力してください。`),
    /** プロフィールの URL（/{aliasId}）に使う ID。大文字・小文字は入力どおり保存する */
    aliasId: z
        .string(ALIAS_ID_REQUIRED)
        .min(1, ALIAS_ID_REQUIRED)
        .max(MAX_ALIAS_ID_LENGTH, `ユーザーIDは${MAX_ALIAS_ID_LENGTH}文字以内で入力してください。`)
        .regex(ALIAS_ID_PATTERN, "ユーザーIDは半角英字で入力してください。")
        // ルート名などと重なる ID は使えない（プロフィールの URL が解決できなくなる・なりすましを防ぐ）
        .refine((aliasId) => !RESERVED_ALIAS_IDS.has(aliasId.toLowerCase()), "このユーザーIDは使用できません。"),
    /** 自己紹介。前後の空白を除いて保存し、空なら消す。省くと今の値のまま */
    bio: z
        .string()
        .trim()
        .max(MAX_USER_BIO_LENGTH, `自己紹介は${MAX_USER_BIO_LENGTH}文字以内で入力してください。`)
        .optional(),
});

export type UpdateProfileInput = z.input<typeof updateProfileInput>;

export type UpdatedProfile = {
    /** 保存したあとの alias_id。web はプロフィールのページを再検証する */
    aliasId: string;
};

/**
 * ログインしたユーザーのプロフィール（名前・ユーザーID・自己紹介）を変える。
 * ユーザーIDは、大文字・小文字の違いも含めて、ほかの人と重なれば ALREADY_EXISTS にする
 * （DB にも lower(alias_id) の一意インデックスがある。同時に保存されて DB で止まったときも ALREADY_EXISTS）
 */
export async function updateProfile(
    db: Db,
    actor: Actor,
    input: UpdateProfileInput,
): Promise<CoreResult<UpdatedProfile>> {
    const me = await findMe(db, actor);
    if (!me) {
        return fail(ErrorCode.AUTH_REQUIRED, "ユーザーが見つかりません。");
    }

    const parsed = parseInput(updateProfileInput, input);
    if (!parsed.ok) {
        return parsed;
    }
    const { name, aliasId, bio } = parsed.value;

    const duplicated = await db.public_users.findFirst({
        where: {
            id: { not: me.id },
            alias_id: { equals: aliasId, mode: "insensitive" },
        },
        select: { id: true },
    });
    if (duplicated) {
        return fail(ErrorCode.ALREADY_EXISTS, ALIAS_ID_TAKEN);
    }

    try {
        await db.public_users.update({
            where: { id: me.id },
            data: {
                name,
                alias_id: aliasId,
                ...(bio !== undefined ? { bio: bio || null } : {}),
            },
        });
    } catch (error) {
        // 確かめてから保存するまでの間に、ほかの人が同じ ID を保存した。一意インデックス（式）の違反は P2002 で届く
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
            return fail(ErrorCode.ALREADY_EXISTS, ALIAS_ID_TAKEN);
        }

        throw error;
    }

    return ok({ aliasId });
}

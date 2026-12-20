import { z } from "zod";
import type { Actor } from "../actor";
import type { Db } from "../db";
import { ErrorCode, fail, ok, type CoreResult } from "../result";
import { isValidOwnedImagePath } from "../storage-path";
import { parseInput } from "../validation";
import { findMe } from "./find-me";

const INVALID_IMAGE = "画像の指定が不正です。";

export const updateProfileImageInput = z.object({
    /** クライアントが user_profiles バケットへ直接アップロードした画像のパス。自分のフォルダの下か、は関数の中で確かめる */
    imagePath: z.string(INVALID_IMAGE),
});

export type UpdateProfileImageInput = z.input<typeof updateProfileImageInput>;

/**
 * ログインしたユーザーのプロフィール画像を変える。
 * 画像はクライアントが Storage に直接アップロードしてあり、ここではパスだけを受け取る。
 * 他人のファイルを使わせないため、パスが自分のフォルダ（{auth_id}/...）の下かを確かめる。
 * 前の画像は Storage から消さない（今までどおり）
 */
export async function updateProfileImage(
    db: Db,
    actor: Actor,
    input: UpdateProfileImageInput,
): Promise<CoreResult> {
    const me = await findMe(db, actor);
    if (!me) {
        return fail(ErrorCode.AUTH_REQUIRED, "ユーザーが見つかりません。");
    }

    const parsed = parseInput(updateProfileImageInput, input);
    if (!parsed.ok) {
        return parsed;
    }
    const { imagePath } = parsed.value;

    if (!isValidOwnedImagePath(imagePath, me.authId)) {
        return fail(ErrorCode.VALIDATION_ERROR, INVALID_IMAGE);
    }

    await db.public_users.update({
        where: { id: me.id },
        data: { image: imagePath },
    });

    return ok();
}

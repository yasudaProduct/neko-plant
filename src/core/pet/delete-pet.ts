import type { Actor } from "../actor";
import type { Db } from "../db";
import { isId } from "../id";
import { ErrorCode, fail, ok, type CoreResult } from "../result";
import { findMe } from "../user/find-me";
import { PET_NOT_FOUND } from "./pet-input";

export type DeletePetInput = {
    petId: number;
};

export type DeletedPet = {
    /** 飼い主の alias_id。web はプロフィールのページを再検証する */
    aliasId: string;
};

/**
 * ログインしたユーザーの飼い猫を消す。
 * 他人の猫と、もう無い猫（別のタブで消したなど）は NOT_FOUND。ID として正しくない値のときも、DB に問い合わせずに NOT_FOUND。
 * 猫を付けた投稿からは、猫のタグだけが外れる（post_pets の ON DELETE CASCADE）。
 * 猫の写真は Storage から消さない（今までどおり）
 */
export async function deletePet(db: Db, actor: Actor, input: DeletePetInput): Promise<CoreResult<DeletedPet>> {
    const me = await findMe(db, actor);
    if (!me) {
        return fail(ErrorCode.AUTH_REQUIRED, "ユーザーが見つかりません。");
    }

    if (!isId(input.petId)) {
        return fail(ErrorCode.NOT_FOUND, PET_NOT_FOUND);
    }

    // 飼い主でも絞って消す（他人の猫は0件になる）
    const { count } = await db.pets.deleteMany({
        where: { id: input.petId, user_id: me.id },
    });
    if (count === 0) {
        return fail(ErrorCode.NOT_FOUND, PET_NOT_FOUND);
    }

    return ok({ aliasId: me.aliasId });
}

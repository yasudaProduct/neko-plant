import { z } from "zod";
import type { Actor } from "../actor";
import type { Db } from "../db";
import { isId } from "../id";
import { ErrorCode, fail, ok, type CoreResult } from "../result";
import { isValidOwnedImagePath } from "../storage-path";
import { findMe } from "../user/find-me";
import { parseInput } from "../validation";
import {
    INVALID_PET_IMAGE,
    NEKO_SPECIES_NOT_FOUND,
    nekoSpeciesExists,
    PET_NOT_FOUND,
    petAgeInput,
    petBirthdayInput,
    petImagePathInput,
    petNameInput,
    petSexInput,
    petSpeciesIdInput,
} from "./pet-input";

// 猫の ID は、ここでは数であることだけを確かめる。
// ID として正しくない値（小数など）は、猫が無いのと同じに扱う（updatePet() の中で確かめる）
export const updatePetInput = z.object({
    petId: z.number(),
    name: petNameInput,
    speciesId: petSpeciesIdInput,
    // 写真・性別・誕生日・年齢は、省くと今の値のまま（今までどおり。空に戻すことはできない）
    imagePath: petImagePathInput,
    sex: petSexInput,
    birthday: petBirthdayInput,
    age: petAgeInput,
});

export type UpdatePetInput = z.input<typeof updatePetInput>;

export type UpdatedPet = {
    /** 飼い主の alias_id。web はプロフィールのページを再検証する */
    aliasId: string;
};

/**
 * ログインしたユーザーの飼い猫を変える。
 * 他人の猫は、無いのと同じ NOT_FOUND にする（存在を明かさない）。ID として正しくない値のときも NOT_FOUND。
 * 猫種が無ければ NOT_FOUND
 */
export async function updatePet(db: Db, actor: Actor, input: UpdatePetInput): Promise<CoreResult<UpdatedPet>> {
    const me = await findMe(db, actor);
    if (!me) {
        return fail(ErrorCode.AUTH_REQUIRED, "ユーザーが見つかりません。");
    }

    const parsed = parseInput(updatePetInput, input);
    if (!parsed.ok) {
        return parsed;
    }
    const { petId, name, speciesId, imagePath, sex, birthday, age } = parsed.value;

    const pet = isId(petId)
        ? await db.pets.findFirst({
            where: { id: petId, user_id: me.id },
            select: { id: true },
        })
        : null;
    if (!pet) {
        return fail(ErrorCode.NOT_FOUND, PET_NOT_FOUND);
    }

    if (imagePath && !isValidOwnedImagePath(imagePath, me.authId)) {
        return fail(ErrorCode.VALIDATION_ERROR, INVALID_PET_IMAGE);
    }

    if (!(await nekoSpeciesExists(db, speciesId))) {
        return fail(ErrorCode.NOT_FOUND, NEKO_SPECIES_NOT_FOUND);
    }

    // 飼い主でも絞って更新する。確かめてから保存するまでの間に消されていれば、0件になる
    const { count } = await db.pets.updateMany({
        where: { id: petId, user_id: me.id },
        data: {
            name,
            neko_id: speciesId,
            sex,
            birthday,
            age,
            ...(imagePath ? { image: imagePath } : {}),
        },
    });
    if (count === 0) {
        return fail(ErrorCode.NOT_FOUND, PET_NOT_FOUND);
    }

    return ok({ aliasId: me.aliasId });
}

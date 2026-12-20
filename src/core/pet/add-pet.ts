import { z } from "zod";
import type { Actor } from "../actor";
import type { Db } from "../db";
import { ErrorCode, fail, ok, type CoreResult } from "../result";
import { isValidOwnedImagePath } from "../storage-path";
import { findMe } from "../user/find-me";
import { parseInput } from "../validation";
import {
    INVALID_PET_IMAGE,
    NEKO_SPECIES_NOT_FOUND,
    nekoSpeciesExists,
    petAgeInput,
    petBirthdayInput,
    petImagePathInput,
    petNameInput,
    petSexInput,
    petSpeciesIdInput,
} from "./pet-input";

export const addPetInput = z.object({
    name: petNameInput,
    speciesId: petSpeciesIdInput,
    imagePath: petImagePathInput,
    sex: petSexInput,
    birthday: petBirthdayInput,
    age: petAgeInput,
});

export type AddPetInput = z.input<typeof addPetInput>;

export type AddedPet = {
    petId: number;
    /** 飼い主の alias_id。web はプロフィールのページを再検証する */
    aliasId: string;
};

/**
 * ログインしたユーザーの飼い猫を追加する。
 * 写真はクライアントが Storage に直接アップロードしてあり、ここではパスだけを受け取る（自分のフォルダの下かを確かめる）。
 * 猫種が無ければ NOT_FOUND（ID として正しくない値のときも）
 */
export async function addPet(db: Db, actor: Actor, input: AddPetInput): Promise<CoreResult<AddedPet>> {
    const me = await findMe(db, actor);
    if (!me) {
        return fail(ErrorCode.AUTH_REQUIRED, "ユーザーが見つかりません。");
    }

    const parsed = parseInput(addPetInput, input);
    if (!parsed.ok) {
        return parsed;
    }
    const { name, speciesId, imagePath, sex, birthday, age } = parsed.value;

    if (imagePath && !isValidOwnedImagePath(imagePath, me.authId)) {
        return fail(ErrorCode.VALIDATION_ERROR, INVALID_PET_IMAGE);
    }

    if (!(await nekoSpeciesExists(db, speciesId))) {
        return fail(ErrorCode.NOT_FOUND, NEKO_SPECIES_NOT_FOUND);
    }

    const pet = await db.pets.create({
        data: {
            user_id: me.id,
            name,
            neko_id: speciesId,
            image: imagePath || null,
            sex,
            birthday,
            age,
        },
        select: { id: true },
    });

    return ok({ petId: pet.id, aliasId: me.aliasId });
}

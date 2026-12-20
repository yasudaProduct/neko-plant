// 猫の追加（add-pet.ts）と編集（update-pet.ts）で共通の、入力の確かめ方
import { z } from "zod";
import { sex } from "../../generated/prisma/enums";
import type { Db } from "../db";
import { isId } from "../id";
import { MAX_PET_NAME_LENGTH } from "./limits";

export const INVALID_PET_IMAGE = "画像の指定が不正です。";
export const PET_NOT_FOUND = "飼い猫が見つかりません。";
export const NEKO_SPECIES_NOT_FOUND = "猫種が見つかりません。";

const NAME_MESSAGE = `猫の名前は1〜${MAX_PET_NAME_LENGTH}文字で入力してください。`;
const BIRTHDAY_FORMAT = "誕生日は YYYY/MM/DD 形式で入力してください。";
const BIRTHDAY_INVALID = "誕生日の日付が正しくありません。";
const AGE_MESSAGE = "年齢は0以上の整数で入力してください。";

/** pets.age（PostgreSQL の integer）に入る上限 */
const MAX_DB_INTEGER = 2_147_483_647;

/** 猫の名前 */
export const petNameInput = z.string(NAME_MESSAGE).min(1, NAME_MESSAGE).max(MAX_PET_NAME_LENGTH, NAME_MESSAGE);

/** 猫種（neko）の ID。数であることだけを確かめ、ある猫種かは関数の中で確かめる（nekoSpeciesExists） */
export const petSpeciesIdInput = z.number("猫種を選択してください。");

/** クライアントが user_pets バケットへ直接アップロードした写真のパス。自分のフォルダの下か、は関数の中で確かめる */
export const petImagePathInput = z.string(INVALID_PET_IMAGE).optional();

/** 性別（DB の enum の sex） */
export const petSexInput = z.enum(sex, "性別の指定が不正です。").optional();

/**
 * 誕生日。"YYYY/MM/DD"（画面の形式）か "YYYY-MM-DD" を、その日の 0 時（UTC）の Date にする。
 * pets.birthday は日付の型なので、サーバーのタイムゾーンで日がずれないように UTC で作る。
 * 無い日付（2月30日など）は検証エラーにする（new Date() は 3月1日などに繰り上げてしまうため）。
 * 空の文字列は、省いたのと同じに扱う
 */
export const petBirthdayInput = z
    .string(BIRTHDAY_FORMAT)
    .transform((value, ctx) => {
        if (value === "") {
            return undefined;
        }

        const match = /^(\d{4})([/-])(\d{2})\2(\d{2})$/.exec(value);
        if (!match) {
            ctx.issues.push({ code: "custom", message: BIRTHDAY_FORMAT, input: value });
            return z.NEVER;
        }

        const year = Number(match[1]);
        const month = Number(match[3]);
        const day = Number(match[4]);
        const date = new Date(Date.UTC(year, month - 1, day));
        // 繰り上がった日付と、0〜99 年（Date.UTC が 1900 年代にする）を弾く
        if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) {
            ctx.issues.push({ code: "custom", message: BIRTHDAY_INVALID, input: value });
            return z.NEVER;
        }

        return date;
    })
    .optional();

/** 年齢（0 以上の整数） */
export const petAgeInput = z
    .number(AGE_MESSAGE)
    .int(AGE_MESSAGE)
    .min(0, AGE_MESSAGE)
    .max(MAX_DB_INTEGER, "年齢が大きすぎます。")
    .optional();

/** 猫種があるか。ID として正しくない値（小数など）は、DB に問い合わせずに、無いものとして扱う */
export async function nekoSpeciesExists(db: Db, speciesId: number): Promise<boolean> {
    if (!isId(speciesId)) {
        return false;
    }

    const neko = await db.neko.findUnique({
        where: { id: speciesId },
        select: { id: true },
    });

    return neko !== null;
}

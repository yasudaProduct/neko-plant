// 植物の追加（add-plant.ts）と編集（update-plant.ts）で共通の、名前の確かめ方
import { z } from "zod";
import { Prisma } from "../../generated/prisma/client";
import type { Db } from "../db";
import { ErrorCode, fail, type CoreError } from "../result";
import { MAX_PLANT_NAME_LENGTH } from "./limits";
import { normalizePlantName } from "./plant-name";
import { findPlantByNameKey } from "./plant-name-query";

const DUPLICATE_PLANT_NAME = "植物名が重複しています。";

/**
 * 植物名の入力。保存する値（正規化した名前）に変えてから、空でないかと長さを確かめる。
 * 空白だけの入力は正規化で空になるので、検証は正規化のあとに掛ける (従来は "   " が名前として保存できた)。
 * plants.name は長さ無制限の varchar なので、長さは DB では止まらない
 */
export const plantNameInput = z
    .string()
    .overwrite(normalizePlantName)
    .min(1, "植物の名前は必須です。")
    .max(MAX_PLANT_NAME_LENGTH, `植物の名前は${MAX_PLANT_NAME_LENGTH}文字以内で入力してください。`);

/** 名前が重なっていた植物（ALREADY_EXISTS の data）。投稿画面と /plants/new は、この ID で既にある植物への「こちら」リンクを出す */
export type DuplicatePlant = {
    plantId: number;
};

type DuplicatePlantFailure = { ok: false; error: CoreError<DuplicatePlant> };

/**
 * 正規化キーが同じ植物が既にあれば ALREADY_EXISTS（とその植物の ID）を返す。無ければ null。
 * 判定は DB の一意インデックスと同じ正規化キーで行う。excludeId は編集のときの自分自身
 */
export async function findDuplicatePlantName(
    db: Db,
    name: string,
    excludeId?: number,
): Promise<DuplicatePlantFailure | null> {
    const existing = await findPlantByNameKey(db, name, excludeId);

    return existing ? fail(ErrorCode.ALREADY_EXISTS, DUPLICATE_PLANT_NAME, { plantId: existing.id }) : null;
}

/**
 * 一意インデックス違反 (P2002) を「既にあります + その ID」に変換する。
 * 該当しなければ null を返し、呼び出し側は例外を投げ直す（想定外の失敗）。
 *
 * Prisma は式インデックスを認識しないため、P2002 が唯一の通知手段になる。
 * 投稿フローは新規植物を逐次 addPlant するので、送信の二度押しや2ユーザーの
 * 同時登録で事前チェックと INSERT の間に競合が実際に起きる。これが無いと
 * 想定外のエラーになり、投稿全体が中断してしまう
 * (植物は登録済みなのに投稿できない、という理不尽な失敗)。
 * JS と PG の Unicode 実装差で正規化結果がずれた場合の保険も兼ねる。
 */
export async function recoverDuplicatePlantName(
    db: Db,
    error: unknown,
    name: string,
    excludeId?: number,
): Promise<DuplicatePlantFailure | null> {
    if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== "P2002") {
        return null;
    }

    const existing = await findPlantByNameKey(db, name, excludeId);

    return fail(ErrorCode.ALREADY_EXISTS, DUPLICATE_PLANT_NAME, existing ? { plantId: existing.id } : undefined);
}

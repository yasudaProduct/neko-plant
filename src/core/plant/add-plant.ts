import { z } from "zod";
import type { Actor } from "../actor";
import type { Db } from "../db";
import { ErrorCode, fail, ok, type CoreResult } from "../result";
import { findMe } from "../user/find-me";
import { parseInput } from "../validation";
import {
    findDuplicatePlantName,
    plantNameInput,
    recoverDuplicatePlantName,
    type DuplicatePlant,
} from "./plant-name-input";

export const addPlantInput = z.object({
    /** 植物名。正規化して保存する（大文字・小文字は入力どおり残す） */
    name: plantNameInput,
});

export type AddPlantInput = z.input<typeof addPlantInput>;

export type AddedPlant = {
    plantId: number;
};

/**
 * 植物を図鑑に足す（投稿画面と /plants/new から）。ログインしていれば誰でも足せる。
 * 正規化キーが同じ植物が既にあれば ALREADY_EXISTS と、その植物の ID を返す
 */
export async function addPlant(
    db: Db,
    actor: Actor,
    input: AddPlantInput,
): Promise<CoreResult<AddedPlant, DuplicatePlant>> {
    // 植物は誰のものでもないが、ほかの書き込みと同じく、ログインしたユーザーの行があることは確かめる
    const me = await findMe(db, actor);
    if (!me) {
        return fail(ErrorCode.AUTH_REQUIRED, "ユーザーが見つかりません。");
    }

    const parsed = parseInput(addPlantInput, input);
    if (!parsed.ok) {
        return parsed;
    }

    const { name } = parsed.value;

    const duplicate = await findDuplicatePlantName(db, name);
    if (duplicate) {
        return duplicate;
    }

    try {
        const plant = await db.plants.create({
            data: { name },
            select: { id: true },
        });

        return ok({ plantId: plant.id });
    } catch (error) {
        const recovered = await recoverDuplicatePlantName(db, error, name);
        if (recovered) {
            return recovered;
        }

        throw error;
    }
}

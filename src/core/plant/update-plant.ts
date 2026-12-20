import { z } from "zod";
import type { Actor } from "../actor";
import type { Db } from "../db";
import { isId } from "../id";
import { ErrorCode, fail, ok, type CoreResult } from "../result";
import { findMe } from "../user/find-me";
import { parseInput } from "../validation";
import {
    findDuplicatePlantName,
    plantNameInput,
    recoverDuplicatePlantName,
    type DuplicatePlant,
} from "./plant-name-input";

// 植物の ID は、ここでは数であることだけを確かめる。
// ID として正しくない値（小数など）は、植物が無いのと同じに扱う（updatePlant() の中で確かめる）
export const updatePlantInput = z.object({
    plantId: z.number(),
    /** 植物名。正規化して保存する（大文字・小文字は入力どおり残す） */
    name: plantNameInput,
    // 分類。省くと今の値のまま、null を渡すと消す
    /** 学名 */
    scientificName: z.string().nullish(),
    /** 科 */
    family: z.string().nullish(),
    /** 属 */
    genus: z.string().nullish(),
    /** 種 */
    species: z.string().nullish(),
});

export type UpdatePlantInput = z.input<typeof updatePlantInput>;

export type UpdatedPlant = {
    plantId: number;
};

/**
 * 植物の名前と分類（学名・科・属・種）を変える。管理者だけ。
 * 植物は全ユーザーで共有するので、一般のユーザーには FORBIDDEN を返す
 * （Prisma は RLS をバイパスするので、ここでの確認が実質の防壁）。
 * 植物が無ければ NOT_FOUND（ID として正しくない値のときも）。名前がほかの植物と重なれば ALREADY_EXISTS と、その植物の ID を返す
 */
export async function updatePlant(
    db: Db,
    actor: Actor,
    input: UpdatePlantInput,
): Promise<CoreResult<UpdatedPlant, DuplicatePlant>> {
    const me = await findMe(db, actor);
    if (!me) {
        return fail(ErrorCode.AUTH_REQUIRED, "ユーザーが見つかりません。");
    }

    if (!me.isAdmin) {
        return fail(ErrorCode.FORBIDDEN, "植物の編集には管理者権限が必要です。");
    }

    const parsed = parseInput(updatePlantInput, input);
    if (!parsed.ok) {
        return parsed;
    }

    const { plantId, name, scientificName, family, genus, species } = parsed.value;

    const plant = isId(plantId)
        ? await db.plants.findUnique({ where: { id: plantId }, select: { id: true } })
        : null;

    if (!plant) {
        return fail(ErrorCode.NOT_FOUND, "植物が見つかりません。");
    }

    // 自分以外に正規化キーが一致する植物がないか (DB の一意インデックスと同じ基準)
    const duplicate = await findDuplicatePlantName(db, name, plantId);
    if (duplicate) {
        return duplicate;
    }

    try {
        await db.plants.update({
            where: { id: plantId },
            data: {
                name,
                scientific_name: scientificName,
                family,
                genus,
                species,
            },
        });

        return ok({ plantId });
    } catch (error) {
        const recovered = await recoverDuplicatePlantName(db, error, name, plantId);
        if (recovered) {
            return recovered;
        }

        throw error;
    }
}

import type { Actor } from "../actor";
import type { Db } from "../db";
import { isId } from "../id";
import { ErrorCode, fail, ok, type CoreResult } from "../result";
import { findMe } from "../user/find-me";

export type DeletePlantInput = {
    plantId: number;
};

/**
 * 植物を図鑑から消す。管理者だけ。
 * post_plants が ON DELETE CASCADE のため、削除は全ユーザーの投稿タグを巻き込む。一般のユーザーには FORBIDDEN を返す。
 * 植物が無ければ NOT_FOUND（ID として正しくない値のときも、DB に問い合わせずに NOT_FOUND）
 */
export async function deletePlant(db: Db, actor: Actor, input: DeletePlantInput): Promise<CoreResult> {
    const me = await findMe(db, actor);
    if (!me) {
        return fail(ErrorCode.AUTH_REQUIRED, "ユーザーが見つかりません。");
    }

    if (!me.isAdmin) {
        return fail(ErrorCode.FORBIDDEN, "植物の削除には管理者権限が必要です。");
    }

    const plant = isId(input.plantId)
        ? await db.plants.findUnique({ where: { id: input.plantId }, select: { id: true } })
        : null;

    if (!plant) {
        return fail(ErrorCode.NOT_FOUND, "植物が見つかりません。");
    }

    await db.plants.delete({
        where: { id: input.plantId },
    });

    return ok();
}

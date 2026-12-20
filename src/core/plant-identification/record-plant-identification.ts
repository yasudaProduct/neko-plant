import type { Actor } from "../actor";
import type { Db } from "../db";
import { ErrorCode, fail, ok, type CoreResult } from "../result";
import { findMe } from "../user/find-me";

/**
 * AI 判定を1回として記録する（回数の上限に数える）。AI の API を呼ぶ直前に呼ぶ。
 * API が失敗したときも1回として数え、エラーのときの連打で費用がかさむのを防ぐ。
 * 画像も判定の結果も保存しない（doc/03-architecture/ai-plant-identification.md）
 */
export async function recordPlantIdentification(db: Db, actor: Actor): Promise<CoreResult> {
    const me = await findMe(db, actor);
    if (!me) {
        return fail(ErrorCode.AUTH_REQUIRED, "ユーザーが見つかりません。");
    }

    await db.plant_identification_logs.create({
        data: { user_id: me.id },
        select: { id: true },
    });

    return ok();
}

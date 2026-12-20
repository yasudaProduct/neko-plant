import type { Actor } from "../actor";
import type { Db } from "../db";
import { ErrorCode, fail, ok, type CoreResult } from "../result";
import { findMe } from "../user/find-me";
import type { PlantIdentificationLimits } from "./limits";

const MINUTE_MS = 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

export type CheckPlantIdentificationLimitInput = {
    /** 回数の上限。値は呼び出し側が決める（既定値は ./limits.ts） */
    limits: PlantIdentificationLimits;
};

function isPositiveInteger(value: number): boolean {
    return Number.isInteger(value) && value > 0;
}

/**
 * AI 判定をしてよいか（回数の上限に達していないか）を確かめる。
 * 有料の API の濫用を防ぐため、ユーザーごとに直近1分と24時間の判定の記録を数える。
 *
 * ここでは記録しない。API を呼ぶ直前に recordPlantIdentification() で記録する
 * （画像が正しくないときや、AI が設定されていないときは、回数に数えないため）。
 */
export async function checkPlantIdentificationLimit(
    db: Db,
    actor: Actor,
    input: CheckPlantIdentificationLimitInput,
): Promise<CoreResult> {
    const { perMinute, perDay } = input.limits;

    // 上限が効かなくなる値（0、小数、NaN など）は、黙って通さずに失敗させる。呼び出し側の設定の誤り
    if (!isPositiveInteger(perMinute) || !isPositiveInteger(perDay)) {
        throw new Error(`AI 判定の回数の上限が正しくありません（1分 ${perMinute}・24時間 ${perDay}）`);
    }

    const me = await findMe(db, actor);
    if (!me) {
        return fail(ErrorCode.AUTH_REQUIRED, "ユーザーが見つかりません。");
    }

    const now = Date.now();
    const [countLastMinute, countLastDay] = await Promise.all([
        db.plant_identification_logs.count({
            where: { user_id: me.id, created_at: { gte: new Date(now - MINUTE_MS) } },
        }),
        db.plant_identification_logs.count({
            where: { user_id: me.id, created_at: { gte: new Date(now - DAY_MS) } },
        }),
    ]);

    if (countLastMinute >= perMinute || countLastDay >= perDay) {
        return fail(
            ErrorCode.RATE_LIMITED,
            "AI判定の利用回数が上限に達しました。時間をおいて再度お試しください。",
        );
    }

    return ok();
}

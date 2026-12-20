// AI 植物判定の回数の上限。core の checkPlantIdentificationLimit() には、呼び出し側が値を決めて渡す。
// core は環境変数を読まないため（doc/03-architecture/core.md）。web は同名の環境変数で上書きできる（E2E で緩めるため）

/**
 * 1分あたりの上限回数の既定値（バースト抑止）。
 * 写真ごとに判定するため、1投稿で最大 MAX_POST_IMAGES（../post/limits.ts）回消費する。
 */
export const AI_IDENTIFY_RATE_LIMIT_PER_MINUTE = 10;

/** 24時間あたりの上限回数の既定値（コスト濫用抑止） */
export const AI_IDENTIFY_RATE_LIMIT_PER_DAY = 50;

/** AI 判定の回数の上限。どちらも正の整数 */
export type PlantIdentificationLimits = {
    /** 直近1分の上限回数 */
    perMinute: number;
    /** 直近24時間の上限回数 */
    perDay: number;
};

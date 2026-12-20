import type { z } from "zod";
import { ErrorCode, fail, ok, type CoreResult } from "./result";

/** スキーマで文言を決めていない検証エラーのメッセージ */
export const INVALID_INPUT_MESSAGE = "入力内容を確認してください。";

/**
 * 入力を zod のスキーマで検証する。通らなければ、最初の問題の文言で VALIDATION_ERROR を返す。
 * Server Action にも API にも型どおりでない値が届くので、core の関数の入口で必ず通す。
 * 文言はスキーマの中で決める。決めていない問題は INVALID_INPUT_MESSAGE にする（zod の英語の文言をユーザーに見せない）。
 * 失敗に data は付けない（never）。失敗のときに data を返す操作（植物の追加など）からも、そのまま返せるようにするため
 */
export function parseInput<S extends z.ZodType>(schema: S, input: unknown): CoreResult<z.output<S>, never> {
    const parsed = schema.safeParse(input, { error: () => INVALID_INPUT_MESSAGE });

    if (!parsed.success) {
        return fail(ErrorCode.VALIDATION_ERROR, parsed.error.issues[0]?.message ?? INVALID_INPUT_MESSAGE);
    }

    return ok(parsed.data);
}

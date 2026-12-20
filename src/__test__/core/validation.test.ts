import { describe, expect, it } from "vitest";
import { z } from "zod";
import { ErrorCode } from "@/core/result";
import { INVALID_INPUT_MESSAGE, parseInput } from "@/core/validation";

const schema = z.object({
    name: z.string("名前を入力してください。").min(1, "名前を入力してください。"),
    count: z.number().max(3, "3つまでです。"),
});

describe("parseInput", () => {
    it("通れば、検証したあとの値を返す (スキーマに無いキーは落とす)", () => {
        expect(parseInput(schema, { name: "ミケ", count: 1, role: "admin" })).toEqual({
            ok: true,
            value: { name: "ミケ", count: 1 },
        });
    });

    it("通らなければ、最初の問題のスキーマの文言で VALIDATION_ERROR を返す", () => {
        expect(parseInput(schema, { name: "", count: 4 })).toEqual({
            ok: false,
            error: { code: ErrorCode.VALIDATION_ERROR, message: "名前を入力してください。" },
        });
    });

    it.each([
        ["スキーマで文言を決めていない問題", { name: "ミケ", count: "1" }],
        ["オブジェクトでない入力", null],
    ])("%sは、zod の英語の文言ではなく既定のメッセージにする", (_, input) => {
        expect(parseInput(schema, input)).toEqual({
            ok: false,
            error: { code: ErrorCode.VALIDATION_ERROR, message: INVALID_INPUT_MESSAGE },
        });
    });
});

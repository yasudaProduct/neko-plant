import { describe, expect, it } from "vitest";
import { ErrorCode, fail, ok, type CoreResult } from "@/core/result";
import { ActionErrorCode } from "@/types/common";

describe("ok", () => {
    it("値を value に入れて成功を返す", () => {
        expect(ok({ postId: 1 })).toEqual({ ok: true, value: { postId: 1 } });
    });

    it("値の無い成功も返せる", () => {
        expect(ok()).toEqual({ ok: true, value: undefined });
    });
});

describe("fail", () => {
    it("コードとメッセージを error に入れて失敗を返す", () => {
        expect(fail(ErrorCode.NOT_FOUND, "投稿が見つかりません。")).toEqual({
            ok: false,
            error: { code: ErrorCode.NOT_FOUND, message: "投稿が見つかりません。" },
        });
    });

    it("data を渡さなければ、error に data のキーを作らない", () => {
        expect(fail(ErrorCode.VALIDATION_ERROR, "入力内容を確認してください。").error).not.toHaveProperty("data");
    });

    it("失敗のときにも返したい値を data に入れられる", () => {
        expect(fail(ErrorCode.ALREADY_EXISTS, "植物名が重複しています。", { plantId: 3 })).toEqual({
            ok: false,
            error: { code: ErrorCode.ALREADY_EXISTS, message: "植物名が重複しています。", data: { plantId: 3 } },
        });
    });

    it("想定外の失敗のコードは、型で fail() に渡せないようにしている", () => {
        // 想定外の失敗（DB の障害など）は返さずに throw する決まり。渡せるようになると tsc がこの行で失敗する
        // @ts-expect-error INTERNAL_SERVER_ERROR は DomainErrorCode に含まれない
        const result = fail(ErrorCode.INTERNAL_SERVER_ERROR, "失敗しました。");

        expect(result.ok).toBe(false);
    });
});

describe("CoreResult", () => {
    it("ok で成功と失敗を見分けて、それぞれの中身を読める", () => {
        const results: CoreResult<number>[] = [ok(1), fail(ErrorCode.FORBIDDEN, "権限がありません。")];

        const summaries = results.map((result) => (result.ok ? `value:${result.value}` : `error:${result.error.code}`));

        expect(summaries).toEqual(["value:1", "error:FORBIDDEN"]);
    });
});

describe("ErrorCode", () => {
    it("Server Actions とクライアントが使う ActionErrorCode と同じもの", () => {
        expect(ActionErrorCode).toBe(ErrorCode);
    });
});

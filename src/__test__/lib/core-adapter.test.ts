import { beforeEach, describe, expect, it, vi } from "vitest";
import { ErrorCode } from "@/core/result";
import { getActor, toActionResult } from "@/lib/core-adapter";
import { createClient } from "@/lib/supabase/server";
import { ActionErrorCode } from "@/types/common";

vi.mock("@/lib/supabase/server", () => ({
    createClient: vi.fn(),
}));

type SupabaseServerClient = Awaited<ReturnType<typeof createClient>>;

/** supabase.auth.getUser() が返すユーザーを決める。getSession() は用意しない（使えば失敗する） */
function mockAuthUser(user: { id: string } | null) {
    const getUser = vi.fn().mockResolvedValue({ data: { user }, error: null });
    vi.mocked(createClient).mockResolvedValue({ auth: { getUser } } as unknown as SupabaseServerClient);
    return getUser;
}

describe("getActor", () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it("ログインしていれば、Supabase Auth のユーザー ID を authId にして返す", async () => {
        const getUser = mockAuthUser({ id: "test-auth-id" });

        await expect(getActor()).resolves.toEqual({ authId: "test-auth-id" });
        expect(getUser).toHaveBeenCalledTimes(1);
    });

    it("ログインしていなければ null を返す", async () => {
        mockAuthUser(null);

        await expect(getActor()).resolves.toBeNull();
    });
});

describe("toActionResult", () => {
    it("core のエラーのコードとメッセージを、そのまま ActionResult の失敗にする", () => {
        expect(toActionResult({ code: ErrorCode.NOT_FOUND, message: "投稿が見つかりません。" })).toEqual({
            success: false,
            code: ActionErrorCode.NOT_FOUND,
            message: "投稿が見つかりません。",
        });
    });

    it("data が無ければ、data のキーを作らない", () => {
        expect(toActionResult({ code: ErrorCode.AUTH_REQUIRED, message: "ログインが必要です。" })).not.toHaveProperty("data");
    });

    it("失敗のときの data も渡す", () => {
        expect(
            toActionResult({ code: ErrorCode.ALREADY_EXISTS, message: "植物名が重複しています。", data: { plantId: 3 } }),
        ).toEqual({
            success: false,
            code: ActionErrorCode.ALREADY_EXISTS,
            message: "植物名が重複しています。",
            data: { plantId: 3 },
        });
    });
});

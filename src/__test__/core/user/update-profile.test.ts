import { describe, expect, it, vi } from "vitest";
import type { Db } from "@/core/db";
import { ErrorCode } from "@/core/result";
import { updateProfile } from "@/core/user/update-profile";
import { INVALID_INPUT_MESSAGE } from "@/core/validation";
import { Prisma } from "@/generated/prisma/client";

const actor = { authId: "auth-7" };

/** ログインしたユーザーの public.users の行 */
const me = { id: 7, auth_id: "auth-7", alias_id: "taro", role: "user" };

/** updateProfile が使う db（既定は、行があり、ユーザーIDが重ならない） */
function mockDb(options: { user?: unknown; duplicated?: unknown; update?: () => Promise<unknown> } = {}) {
    const mocks = {
        public_users: {
            findUnique: vi.fn().mockResolvedValue("user" in options ? options.user : me),
            findFirst: vi.fn().mockResolvedValue(options.duplicated ?? null),
            update: vi.fn<(args: { where: { id: number }; data: Record<string, unknown> }) => Promise<unknown>>(
                options.update ?? (() => Promise.resolve({})),
            ),
        },
    };
    return { db: mocks as unknown as Db, mocks };
}

/** lower(alias_id) の一意インデックス違反（DB の 23505 を Prisma が P2002 にしたもの） */
function uniqueViolation() {
    return new Prisma.PrismaClientKnownRequestError("Unique constraint failed", {
        code: "P2002",
        clientVersion: "test",
    });
}

const validationError = (message: string) => ({ ok: false, error: { code: ErrorCode.VALIDATION_ERROR, message } });
const aliasIdTaken = { ok: false, error: { code: ErrorCode.ALREADY_EXISTS, message: "このユーザーIDは既に使用されています。" } };

describe("updateProfile", () => {
    it("名前・ユーザーID・自己紹介（前後の空白を除く）を自分の行に保存し、保存した alias_id を返す", async () => {
        const { db, mocks } = mockDb();

        const result = await updateProfile(db, actor, { name: "はなこ", aliasId: "Hanako", bio: "  猫と暮らしています \n" });

        expect(result).toEqual({ ok: true, value: { aliasId: "Hanako" } });
        expect(mocks.public_users.findUnique).toHaveBeenCalledWith(
            expect.objectContaining({ where: { auth_id: "auth-7" } }),
        );
        // ほかの人との重複は、大文字・小文字を区別せずに、自分を除いて確かめる
        expect(mocks.public_users.findFirst).toHaveBeenCalledWith({
            where: {
                id: { not: 7 },
                alias_id: { equals: "Hanako", mode: "insensitive" },
            },
            select: { id: true },
        });
        expect(mocks.public_users.update).toHaveBeenCalledWith({
            where: { id: 7 },
            data: { name: "はなこ", alias_id: "Hanako", bio: "猫と暮らしています" },
        });
    });

    it("自己紹介を省くと今の値のまま（bio の列を渡さない）", async () => {
        const { db, mocks } = mockDb();

        await updateProfile(db, actor, { name: "たろう", aliasId: "taro" });

        const { data } = mocks.public_users.update.mock.calls[0][0];
        expect(data).toEqual({ name: "たろう", alias_id: "taro" });
        expect(data).not.toHaveProperty("bio");
    });

    it.each([
        ["空", ""],
        ["空白だけ", "  \n "],
    ])("自己紹介が%sなら消す（null）", async (_label, bio) => {
        const { db, mocks } = mockDb();

        await updateProfile(db, actor, { name: "たろう", aliasId: "taro", bio });

        expect(mocks.public_users.update.mock.calls[0][0].data.bio).toBeNull();
    });

    it("自己紹介の長さは前後の空白を除いて数える（300文字と空白は保存できる）", async () => {
        const { db, mocks } = mockDb();
        const bio = "あ".repeat(300);

        const result = await updateProfile(db, actor, { name: "たろう", aliasId: "taro", bio: `  ${bio}  ` });

        expect(result.ok).toBe(true);
        expect(mocks.public_users.update.mock.calls[0][0].data.bio).toBe(bio);
    });

    it("名前は20文字まで、ユーザーIDは10文字まで保存できる", async () => {
        const { db } = mockDb();

        const result = await updateProfile(db, actor, { name: "あ".repeat(20), aliasId: "a".repeat(10) });

        expect(result.ok).toBe(true);
    });

    it("ログインしたユーザーの行が無ければ AUTH_REQUIRED（重複を確かめず、保存しない）", async () => {
        const { db, mocks } = mockDb({ user: null });

        const result = await updateProfile(db, actor, { name: "たろう", aliasId: "taro" });

        expect(result).toEqual({ ok: false, error: { code: ErrorCode.AUTH_REQUIRED, message: "ユーザーが見つかりません。" } });
        expect(mocks.public_users.findFirst).not.toHaveBeenCalled();
        expect(mocks.public_users.update).not.toHaveBeenCalled();
    });

    // 文言は画面の入力欄と同じ（src/app/settings/profile/AccountPageContent.tsx）
    it.each([
        ["名前が空", { name: "" }, "ユーザー名は必須です。"],
        ["名前が21文字", { name: "あ".repeat(21) }, "ユーザー名は20文字以内で入力してください。"],
        ["名前が無い", { name: undefined }, "ユーザー名は必須です。"],
        ["ユーザーIDが空", { aliasId: "" }, "ユーザーIDは必須です。"],
        ["ユーザーIDが11文字", { aliasId: "a".repeat(11) }, "ユーザーIDは10文字以内で入力してください。"],
        ["ユーザーIDに数字", { aliasId: "taro1" }, "ユーザーIDは半角英字で入力してください。"],
        ["ユーザーIDに記号", { aliasId: "ta-ro" }, "ユーザーIDは半角英字で入力してください。"],
        ["ユーザーIDが予約語", { aliasId: "admin" }, "このユーザーIDは使用できません。"],
        ["ユーザーIDが大文字の予約語", { aliasId: "Settings" }, "このユーザーIDは使用できません。"],
        ["自己紹介が301文字", { bio: "あ".repeat(301) }, "自己紹介は300文字以内で入力してください。"],
        ["自己紹介が文字列でない", { bio: 123 }, INVALID_INPUT_MESSAGE],
    ])("%sなら VALIDATION_ERROR（重複を確かめず、保存しない）", async (_label, overrides, message) => {
        const { db, mocks } = mockDb();

        const result = await updateProfile(db, actor, { name: "たろう", aliasId: "taro", ...overrides } as never);

        expect(result).toEqual(validationError(message));
        expect(mocks.public_users.findFirst).not.toHaveBeenCalled();
        expect(mocks.public_users.update).not.toHaveBeenCalled();
    });

    it("ほかの人が使っているユーザーID（大文字・小文字の違いも）は ALREADY_EXISTS（保存しない）", async () => {
        const { db, mocks } = mockDb({ duplicated: { id: 8 } });

        const result = await updateProfile(db, actor, { name: "たろう", aliasId: "Sakura" });

        expect(result).toEqual(aliasIdTaken);
        expect(mocks.public_users.update).not.toHaveBeenCalled();
    });

    it("確かめたあとに、ほかの人が同じ ID を保存していた（P2002）なら ALREADY_EXISTS", async () => {
        const { db } = mockDb({ update: () => Promise.reject(uniqueViolation()) });

        await expect(updateProfile(db, actor, { name: "たろう", aliasId: "sakura" })).resolves.toEqual(aliasIdTaken);
    });

    it("一意インデックスの違反でない DB のエラーは throw する（呼び出し側が通知する）", async () => {
        const dbError = new Prisma.PrismaClientKnownRequestError("Foreign key constraint failed", {
            code: "P2003",
            clientVersion: "test",
        });
        const { db } = mockDb({ update: () => Promise.reject(dbError) });

        await expect(updateProfile(db, actor, { name: "たろう", aliasId: "taro" })).rejects.toBe(dbError);
    });
});

import { describe, expect, it, vi } from "vitest";
import type { Db } from "@/core/db";
import { ErrorCode } from "@/core/result";
import { updateProfileImage } from "@/core/user/update-profile-image";

const actor = { authId: "auth-7" };
const me = { id: 7, auth_id: "auth-7", alias_id: "taro", role: "user" };

function mockDb(user: unknown = me) {
    const mocks = {
        public_users: {
            findUnique: vi.fn().mockResolvedValue(user),
            update: vi.fn().mockResolvedValue({}),
        },
    };
    return { db: mocks as unknown as Db, mocks };
}

const invalidImage = { ok: false, error: { code: ErrorCode.VALIDATION_ERROR, message: "画像の指定が不正です。" } };

describe("updateProfileImage", () => {
    it("自分のフォルダの画像のパスを、自分の行に保存する", async () => {
        const { db, mocks } = mockDb();

        const result = await updateProfileImage(db, actor, { imagePath: "auth-7/profile_1.jpg" });

        expect(result).toEqual({ ok: true, value: undefined });
        expect(mocks.public_users.update).toHaveBeenCalledWith({
            where: { id: 7 },
            data: { image: "auth-7/profile_1.jpg" },
        });
    });

    it.each([
        ["他人のフォルダ", "auth-8/profile_1.jpg"],
        ["フォルダの外を指す", "auth-7/../auth-8/profile_1.jpg"],
        ["フォルダが無い", "profile_1.jpg"],
        ["空", ""],
        ["文字列でない", 123],
    ])("%sのパスは VALIDATION_ERROR（保存しない）", async (_label, imagePath) => {
        const { db, mocks } = mockDb();

        const result = await updateProfileImage(db, actor, { imagePath } as never);

        expect(result).toEqual(invalidImage);
        expect(mocks.public_users.update).not.toHaveBeenCalled();
    });

    it("ログインしたユーザーの行が無ければ AUTH_REQUIRED（保存しない）", async () => {
        const { db, mocks } = mockDb(null);

        const result = await updateProfileImage(db, actor, { imagePath: "auth-7/profile_1.jpg" });

        expect(result).toEqual({ ok: false, error: { code: ErrorCode.AUTH_REQUIRED, message: "ユーザーが見つかりません。" } });
        expect(mocks.public_users.update).not.toHaveBeenCalled();
    });
});

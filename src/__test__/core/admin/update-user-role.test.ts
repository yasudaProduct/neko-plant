import { describe, expect, it } from "vitest";
import { updateUserRole } from "@/core/admin/update-user-role";
import { ErrorCode } from "@/core/result";
import { actor, authRequired, expectNoDataAccess, forbidden, mockAdminDb, moderatorRow, userRow } from "./admin-fixtures";

const targetNotFound = { ok: false, error: { code: ErrorCode.NOT_FOUND, message: "対象のユーザーが見つかりません。" } };
const invalidRole = { ok: false, error: { code: ErrorCode.VALIDATION_ERROR, message: "権限の指定が不正です。" } };

describe("updateUserRole", () => {
    it.each(["user", "moderator", "admin"])("管理者は権限を %s に変えられる（権限の列だけを書き換える）", async (role) => {
        const { db, mocks } = mockAdminDb();

        const result = await updateUserRole(db, actor, { userId: 2, role });

        expect(result).toEqual({ ok: true, value: undefined });
        expect(mocks.public_users.updateMany).toHaveBeenCalledWith({ where: { id: 2 }, data: { role } });
    });

    it("管理者は自分の権限も変えられる（今までどおり止めない）", async () => {
        const { db, mocks } = mockAdminDb();

        await expect(updateUserRole(db, actor, { userId: 1, role: "user" })).resolves.toEqual({ ok: true, value: undefined });
        expect(mocks.public_users.updateMany).toHaveBeenCalledWith({ where: { id: 1 }, data: { role: "user" } });
    });

    it.each([
        ["決まっていない権限", "owner"],
        ["大文字の権限", "Admin"],
        ["空の権限", ""],
    ])("%sは VALIDATION_ERROR で、書き換えない", async (_label, role) => {
        const { db, mocks } = mockAdminDb();

        await expect(updateUserRole(db, actor, { userId: 2, role })).resolves.toEqual(invalidRole);
        expect(mocks.public_users.updateMany).not.toHaveBeenCalled();
    });

    it("権限が文字列でなければ、決まった文言で VALIDATION_ERROR", async () => {
        const { db, mocks } = mockAdminDb();

        const result = await updateUserRole(db, actor, { userId: 2, role: 1 } as never);

        expect(result).toEqual({ ok: false, error: { code: ErrorCode.VALIDATION_ERROR, message: "権限の指定が不正です。" } });
        expect(mocks.public_users.updateMany).not.toHaveBeenCalled();
    });

    it("ユーザー ID が数でなければ、入力のエラーで書き換えない", async () => {
        const { db, mocks } = mockAdminDb();

        const result = await updateUserRole(db, actor, { userId: "2", role: "admin" } as never);

        expect(result).toEqual({ ok: false, error: { code: ErrorCode.VALIDATION_ERROR, message: "入力内容を確認してください。" } });
        expect(mocks.public_users.updateMany).not.toHaveBeenCalled();
    });

    it.each([
        ["小数", 2.5],
        ["0", 0],
        ["負の値", -1],
        ["integer を超える値", 2_147_483_648],
    ])("ユーザー ID が%sなら、DB に問い合わせずに NOT_FOUND", async (_label, userId) => {
        const { db, mocks } = mockAdminDb();

        await expect(updateUserRole(db, actor, { userId, role: "admin" })).resolves.toEqual(targetNotFound);
        expect(mocks.public_users.updateMany).not.toHaveBeenCalled();
    });

    it("相手が無い（消えていた）ときは NOT_FOUND", async () => {
        const { db } = mockAdminDb({ updatedCount: 0 });

        await expect(updateUserRole(db, actor, { userId: 99, role: "admin" })).resolves.toEqual(targetNotFound);
    });

    it.each([
        ["一般ユーザー", userRow],
        ["モデレーター", moderatorRow],
    ])("%sは FORBIDDEN で、入力が正しくても書き換えない", async (_label, row) => {
        const { db, mocks } = mockAdminDb({ me: row });

        await expect(updateUserRole(db, actor, { userId: 1, role: "admin" })).resolves.toEqual(forbidden);
        expectNoDataAccess(mocks);
    });

    it("管理者でなければ、入力が正しくなくても FORBIDDEN（権限の確認が先）", async () => {
        const { db } = mockAdminDb({ me: userRow });

        await expect(updateUserRole(db, actor, { userId: 2.5, role: "owner" })).resolves.toEqual(forbidden);
    });

    it("ログインしたユーザーの行が無ければ AUTH_REQUIRED で、書き換えない", async () => {
        const { db, mocks } = mockAdminDb({ me: null });

        await expect(updateUserRole(db, actor, { userId: 2, role: "admin" })).resolves.toEqual(authRequired);
        expectNoDataAccess(mocks);
    });

    it("DB の例外はそのまま投げる（通知は呼び出し側）", async () => {
        const { db, mocks } = mockAdminDb();
        mocks.public_users.updateMany.mockRejectedValue(new Error("DB down"));

        await expect(updateUserRole(db, actor, { userId: 2, role: "admin" })).rejects.toThrow("DB down");
    });
});

import { describe, expect, it } from "vitest";
import { requireAdmin } from "@/core/admin/require-admin";
import { actor, adminRow, authRequired, forbidden, mockAdminDb, moderatorRow, nullRoleRow, userRow } from "./admin-fixtures";

describe("requireAdmin", () => {
    it("管理者なら、ログインしたユーザーを返す", async () => {
        const { db, mocks } = mockAdminDb();

        const result = await requireAdmin(db, actor);

        expect(result).toEqual({ ok: true, value: { id: 1, authId: "auth-admin", aliasId: "testadmin", isAdmin: true } });
        // ロールは JWT ではなく DB から読む
        expect(mocks.public_users.findUnique).toHaveBeenCalledWith(
            expect.objectContaining({ where: { auth_id: "auth-admin" } }),
        );
    });

    it.each([
        ["一般ユーザー", userRow],
        ["モデレーター", moderatorRow],
        ["権限が空のユーザー", nullRoleRow],
    ])("%sは FORBIDDEN", async (_label, row) => {
        const { db } = mockAdminDb({ me: row });

        await expect(requireAdmin(db, actor)).resolves.toEqual(forbidden);
    });

    it("ログインしたユーザーの行が無ければ AUTH_REQUIRED", async () => {
        const { db } = mockAdminDb({ me: null });

        await expect(requireAdmin(db, actor)).resolves.toEqual(authRequired);
    });

    it("管理者の行の値をそのまま使う（別のユーザーの行と取り違えない）", async () => {
        const { db } = mockAdminDb({ me: { ...adminRow, id: 9, alias_id: "boss" } });

        const result = await requireAdmin(db, actor);

        expect(result).toEqual({ ok: true, value: { id: 9, authId: "auth-admin", aliasId: "boss", isAdmin: true } });
    });
});

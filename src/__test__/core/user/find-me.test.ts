import { describe, expect, it, vi } from "vitest";
import type { Db } from "@/core/db";
import { findMe } from "@/core/user/find-me";

function mockDb(user: unknown) {
    const findUnique = vi.fn().mockResolvedValue(user);
    const db = { public_users: { findUnique } } as unknown as Db;
    return { db, findUnique };
}

const actor = { authId: "auth-1" };

describe("findMe", () => {
    it("auth_id で public.users の行を引き、core で使う形にして返す", async () => {
        const { db, findUnique } = mockDb({ id: 1, auth_id: "auth-1", alias_id: "neko_lover", role: "user" });

        const result = await findMe(db, actor);

        expect(result).toEqual({ id: 1, authId: "auth-1", aliasId: "neko_lover", isAdmin: false });
        expect(findUnique).toHaveBeenCalledWith({
            where: { auth_id: "auth-1" },
            select: { id: true, auth_id: true, alias_id: true, role: true },
        });
    });

    it("ロールが admin なら isAdmin を true にする", async () => {
        const { db } = mockDb({ id: 2, auth_id: "auth-1", alias_id: "admin_user", role: "admin" });

        await expect(findMe(db, actor)).resolves.toMatchObject({ isAdmin: true });
    });

    it.each([null, "user", "Admin"])("ロールが %s なら管理者ではない", async (role) => {
        const { db } = mockDb({ id: 1, auth_id: "auth-1", alias_id: "neko_lover", role });

        await expect(findMe(db, actor)).resolves.toMatchObject({ isAdmin: false });
    });

    it("public.users の行が無ければ null を返す", async () => {
        const { db } = mockDb(null);

        await expect(findMe(db, actor)).resolves.toBeNull();
    });

    it("未ログイン (actor が null) なら DB に問い合わせずに null を返す", async () => {
        const { db, findUnique } = mockDb(null);

        await expect(findMe(db, null)).resolves.toBeNull();
        expect(findUnique).not.toHaveBeenCalled();
    });
});

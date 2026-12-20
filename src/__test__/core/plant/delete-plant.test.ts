import { describe, expect, it, vi } from "vitest";
import type { Db } from "@/core/db";
import { deletePlant } from "@/core/plant/delete-plant";
import { ErrorCode } from "@/core/result";
import { actor, admin, me } from "./plant-fixtures";

/** deletePlant が使う db（既定は、管理者が、ある植物を消す） */
function mockDb(options: { user?: unknown; plant?: unknown } = {}) {
    const mocks = {
        public_users: {
            findUnique: vi.fn().mockResolvedValue("user" in options ? options.user : admin),
        },
        plants: {
            findUnique: vi.fn().mockResolvedValue("plant" in options ? options.plant : { id: 1 }),
            delete: vi.fn().mockResolvedValue({ id: 1 }),
        },
    };
    return { db: mocks as unknown as Db, mocks };
}

const notFound = { ok: false, error: { code: ErrorCode.NOT_FOUND, message: "植物が見つかりません。" } };

describe("deletePlant", () => {
    it("管理者は植物を消せる", async () => {
        const { db, mocks } = mockDb();

        const result = await deletePlant(db, actor, { plantId: 1 });

        expect(result).toEqual({ ok: true, value: undefined });
        expect(mocks.plants.findUnique).toHaveBeenCalledWith({ where: { id: 1 }, select: { id: true } });
        expect(mocks.plants.delete).toHaveBeenCalledWith({ where: { id: 1 } });
    });

    it("一般のユーザーは FORBIDDEN（消さない）", async () => {
        const { db, mocks } = mockDb({ user: me });

        const result = await deletePlant(db, actor, { plantId: 1 });

        expect(result).toEqual({ ok: false, error: { code: ErrorCode.FORBIDDEN, message: "植物の削除には管理者権限が必要です。" } });
        expect(mocks.plants.delete).not.toHaveBeenCalled();
    });

    it("ログインしたユーザーの行が無ければ AUTH_REQUIRED（消さない）", async () => {
        const { db, mocks } = mockDb({ user: null });

        const result = await deletePlant(db, actor, { plantId: 1 });

        expect(result).toEqual({ ok: false, error: { code: ErrorCode.AUTH_REQUIRED, message: "ユーザーが見つかりません。" } });
        expect(mocks.plants.delete).not.toHaveBeenCalled();
    });

    it("植物が無ければ NOT_FOUND（今までは DB の例外になり、エラーが通知されていた）", async () => {
        const { db, mocks } = mockDb({ plant: null });

        await expect(deletePlant(db, actor, { plantId: 999 })).resolves.toEqual(notFound);
        expect(mocks.plants.delete).not.toHaveBeenCalled();
    });

    // そのまま渡すと、小数は切り捨てた ID の植物（1.5 なら 1）が消えていた
    it.each([1.5, 0, -1, 2_147_483_648, Number.NaN, "1"])("ID として正しくない値（%s）なら、DB に問い合わせずに NOT_FOUND", async (plantId) => {
        const { db, mocks } = mockDb();

        await expect(deletePlant(db, actor, { plantId: plantId as number })).resolves.toEqual(notFound);
        expect(mocks.plants.findUnique).not.toHaveBeenCalled();
        expect(mocks.plants.delete).not.toHaveBeenCalled();
    });
});

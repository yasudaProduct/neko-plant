import { describe, expect, it, vi } from "vitest";
import type { Db } from "@/core/db";
import { recordPlantIdentification } from "@/core/plant-identification/record-plant-identification";
import { ErrorCode } from "@/core/result";

const actor = { authId: "auth-1" };
const me = { id: 42, auth_id: "auth-1", alias_id: "neko_lover", role: "user" };

function mockDb(options: { user?: unknown } = {}) {
    const mocks = {
        public_users: {
            findUnique: vi.fn().mockResolvedValue("user" in options ? options.user : me),
        },
        plant_identification_logs: {
            create: vi.fn().mockResolvedValue({ id: BigInt(1) }),
        },
    };
    return { db: mocks as unknown as Db, mocks };
}

describe("recordPlantIdentification", () => {
    it("ログインしたユーザーの判定を1回として記録する", async () => {
        const { db, mocks } = mockDb();

        await expect(recordPlantIdentification(db, actor)).resolves.toEqual({ ok: true, value: undefined });

        expect(mocks.public_users.findUnique).toHaveBeenCalledWith(expect.objectContaining({ where: { auth_id: "auth-1" } }));
        expect(mocks.plant_identification_logs.create).toHaveBeenCalledTimes(1);
        expect(mocks.plant_identification_logs.create).toHaveBeenCalledWith({
            data: { user_id: 42 },
            select: { id: true },
        });
    });

    it("public.users の行が無ければ AUTH_REQUIRED（記録しない）", async () => {
        const { db, mocks } = mockDb({ user: null });

        await expect(recordPlantIdentification(db, actor)).resolves.toEqual({
            ok: false,
            error: { code: ErrorCode.AUTH_REQUIRED, message: "ユーザーが見つかりません。" },
        });
        expect(mocks.plant_identification_logs.create).not.toHaveBeenCalled();
    });

    it("DB の失敗は throw する（呼び出し側が通知する）", async () => {
        const { db, mocks } = mockDb();
        mocks.plant_identification_logs.create.mockRejectedValueOnce(new Error("db down"));

        await expect(recordPlantIdentification(db, actor)).rejects.toThrow("db down");
    });
});

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Db } from "@/core/db";
import { checkPlantIdentificationLimit } from "@/core/plant-identification/check-plant-identification-limit";
import { ErrorCode } from "@/core/result";

const actor = { authId: "auth-1" };
const me = { id: 42, auth_id: "auth-1", alias_id: "neko_lover", role: "user" };
const limits = { perMinute: 10, perDay: 50 };

const NOW = new Date("2026-12-20T12:00:00Z");
const ONE_MINUTE_AGO = new Date(NOW.getTime() - 60 * 1000);
const ONE_DAY_AGO = new Date(NOW.getTime() - 24 * 60 * 60 * 1000);

type CountArgs = { where: { user_id: number; created_at: { gte: Date } } };

/** 直近1分と24時間の判定の回数を返す db（どちらを数えているかは created_at の下限で見分ける） */
function mockDb(options: { user?: unknown; lastMinute?: number; lastDay?: number } = {}) {
    const mocks = {
        public_users: {
            findUnique: vi.fn().mockResolvedValue("user" in options ? options.user : me),
        },
        plant_identification_logs: {
            count: vi.fn(({ where }: CountArgs) =>
                Promise.resolve(
                    where.created_at.gte.getTime() === ONE_MINUTE_AGO.getTime()
                        ? (options.lastMinute ?? 0)
                        : (options.lastDay ?? 0),
                ),
            ),
            create: vi.fn(),
        },
    };
    return { db: mocks as unknown as Db, mocks };
}

const rateLimited = {
    ok: false,
    error: {
        code: ErrorCode.RATE_LIMITED,
        message: "AI判定の利用回数が上限に達しました。時間をおいて再度お試しください。",
    },
};

describe("checkPlantIdentificationLimit", () => {
    beforeEach(() => {
        vi.useFakeTimers();
        vi.setSystemTime(NOW);
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    it("上限に達していなければ ok。ユーザーごとに直近1分と24時間の記録を数える", async () => {
        const { db, mocks } = mockDb({ lastMinute: 9, lastDay: 49 });

        await expect(checkPlantIdentificationLimit(db, actor, { limits })).resolves.toEqual({ ok: true, value: undefined });

        expect(mocks.public_users.findUnique).toHaveBeenCalledWith(expect.objectContaining({ where: { auth_id: "auth-1" } }));
        expect(mocks.plant_identification_logs.count).toHaveBeenCalledTimes(2);
        expect(mocks.plant_identification_logs.count).toHaveBeenCalledWith({
            where: { user_id: 42, created_at: { gte: ONE_MINUTE_AGO } },
        });
        expect(mocks.plant_identification_logs.count).toHaveBeenCalledWith({
            where: { user_id: 42, created_at: { gte: ONE_DAY_AGO } },
        });
    });

    it("記録はしない（API を呼ぶ直前に recordPlantIdentification で記録する）", async () => {
        const { db, mocks } = mockDb();

        await checkPlantIdentificationLimit(db, actor, { limits });

        expect(mocks.plant_identification_logs.create).not.toHaveBeenCalled();
    });

    it("直近1分の回数が上限に達していれば RATE_LIMITED", async () => {
        const { db } = mockDb({ lastMinute: 10, lastDay: 10 });

        await expect(checkPlantIdentificationLimit(db, actor, { limits })).resolves.toEqual(rateLimited);
    });

    it("直近24時間の回数が上限に達していれば RATE_LIMITED", async () => {
        const { db } = mockDb({ lastMinute: 0, lastDay: 50 });

        await expect(checkPlantIdentificationLimit(db, actor, { limits })).resolves.toEqual(rateLimited);
    });

    it("渡された上限で判定する（E2E で環境変数から緩めた値など）", async () => {
        const { db } = mockDb({ lastMinute: 10, lastDay: 50 });

        await expect(
            checkPlantIdentificationLimit(db, actor, { limits: { perMinute: 1000, perDay: 10000 } }),
        ).resolves.toEqual({ ok: true, value: undefined });
    });

    it("public.users の行が無ければ AUTH_REQUIRED（数えない）", async () => {
        const { db, mocks } = mockDb({ user: null });

        await expect(checkPlantIdentificationLimit(db, actor, { limits })).resolves.toEqual({
            ok: false,
            error: { code: ErrorCode.AUTH_REQUIRED, message: "ユーザーが見つかりません。" },
        });
        expect(mocks.plant_identification_logs.count).not.toHaveBeenCalled();
    });

    it.each([
        ["0", { perMinute: 0, perDay: 50 }],
        ["負の数", { perMinute: 10, perDay: -1 }],
        ["小数", { perMinute: 1.5, perDay: 50 }],
        ["NaN", { perMinute: 10, perDay: Number.NaN }],
        ["Infinity", { perMinute: Number.POSITIVE_INFINITY, perDay: 50 }],
    ])("上限の値が%sなら、上限が効かなくなるので例外にする（DB に問い合わせない）", async (_label, badLimits) => {
        const { db, mocks } = mockDb();

        await expect(checkPlantIdentificationLimit(db, actor, { limits: badLimits })).rejects.toThrow(
            "AI 判定の回数の上限が正しくありません",
        );
        expect(mocks.public_users.findUnique).not.toHaveBeenCalled();
        expect(mocks.plant_identification_logs.count).not.toHaveBeenCalled();
    });

    it("DB の失敗は throw する（呼び出し側が通知する）", async () => {
        const { db, mocks } = mockDb();
        mocks.plant_identification_logs.count.mockRejectedValueOnce(new Error("db down"));

        await expect(checkPlantIdentificationLimit(db, actor, { limits })).rejects.toThrow("db down");
    });
});

import { describe, expect, it, vi } from "vitest";
import type { Db } from "@/core/db";
import { updatePlant } from "@/core/plant/update-plant";
import { ErrorCode } from "@/core/result";
import { INVALID_INPUT_MESSAGE } from "@/core/validation";
import { actor, admin, me, squish, uniqueViolation, type RawQuery } from "./plant-fixtures";

/**
 * updatePlant が使う db（既定は、管理者が、ある植物を、重なる名前なしで変える）。
 * $queryRaw は名前の正規化キーでの照合（重複判定）。lookups を順に返す
 */
function mockDb(options: {
    user?: unknown;
    plant?: unknown;
    lookups?: unknown[][];
    update?: () => Promise<unknown>;
} = {}) {
    const $queryRaw = vi.fn<(query: RawQuery) => Promise<unknown[]>>().mockResolvedValue([]);
    for (const rows of options.lookups ?? []) {
        $queryRaw.mockResolvedValueOnce(rows);
    }
    const mocks = {
        public_users: {
            findUnique: vi.fn().mockResolvedValue("user" in options ? options.user : admin),
        },
        plants: {
            findUnique: vi.fn().mockResolvedValue("plant" in options ? options.plant : { id: 1 }),
            update: vi.fn<(args: { where: { id: number }; data: Record<string, unknown> }) => Promise<unknown>>(
                options.update ?? (() => Promise.resolve({ id: 1 })),
            ),
        },
        $queryRaw,
    };
    return { db: mocks as unknown as Db, mocks };
}

const notFound = { ok: false, error: { code: ErrorCode.NOT_FOUND, message: "植物が見つかりません。" } };

describe("updatePlant", () => {
    it("管理者は、名前（正規化する）と分類を変えられる", async () => {
        const { db, mocks } = mockDb();

        const result = await updatePlant(db, actor, {
            plantId: 1,
            name: "  モンステラ　デリシオーサ  ",
            scientificName: "Monstera deliciosa",
            family: "サトイモ科",
            genus: "モンステラ属",
            species: "deliciosa",
        });

        expect(result).toEqual({ ok: true, value: { plantId: 1 } });
        expect(mocks.plants.findUnique).toHaveBeenCalledWith({ where: { id: 1 }, select: { id: true } });
        expect(mocks.plants.update).toHaveBeenCalledWith({
            where: { id: 1 },
            data: {
                name: "モンステラ デリシオーサ",
                scientific_name: "Monstera deliciosa",
                family: "サトイモ科",
                genus: "モンステラ属",
                species: "deliciosa",
            },
        });
    });

    it("分類は省くと今の値のまま、null を渡すと消す", async () => {
        const { db, mocks } = mockDb();

        await updatePlant(db, actor, { plantId: 1, name: "パキラ", scientificName: null });

        const { data } = mocks.plants.update.mock.calls[0][0];
        expect(data.scientific_name).toBeNull();
        // 省いた分類は undefined のまま渡す（Prisma は undefined の列を変えない）
        expect(data.family).toBeUndefined();
        expect(data.genus).toBeUndefined();
        expect(data.species).toBeUndefined();
    });

    it("一般のユーザーは FORBIDDEN（植物を読まず、変えない）", async () => {
        const { db, mocks } = mockDb({ user: me });

        const result = await updatePlant(db, actor, { plantId: 1, name: "パキラ" });

        expect(result).toEqual({ ok: false, error: { code: ErrorCode.FORBIDDEN, message: "植物の編集には管理者権限が必要です。" } });
        expect(mocks.plants.findUnique).not.toHaveBeenCalled();
        expect(mocks.plants.update).not.toHaveBeenCalled();
    });

    it("ログインしたユーザーの行が無ければ AUTH_REQUIRED", async () => {
        const { db, mocks } = mockDb({ user: null });

        const result = await updatePlant(db, actor, { plantId: 1, name: "パキラ" });

        expect(result).toEqual({ ok: false, error: { code: ErrorCode.AUTH_REQUIRED, message: "ユーザーが見つかりません。" } });
        expect(mocks.plants.update).not.toHaveBeenCalled();
    });

    it("名前が51文字以上なら VALIDATION_ERROR（変えない）", async () => {
        const { db, mocks } = mockDb();

        const result = await updatePlant(db, actor, { plantId: 1, name: "あ".repeat(51) });

        expect(result).toEqual({
            ok: false,
            error: { code: ErrorCode.VALIDATION_ERROR, message: "植物の名前は50文字以内で入力してください。" },
        });
        expect(mocks.plants.update).not.toHaveBeenCalled();
    });

    it.each([
        ["数でない ID", { plantId: "1", name: "パキラ" }],
        ["文字列でない分類", { plantId: 1, name: "パキラ", family: 123 }],
    ])("%sは VALIDATION_ERROR（画面からは送られない）", async (_label, input) => {
        const { db, mocks } = mockDb();

        const result = await updatePlant(db, actor, input as never);

        expect(result).toEqual({ ok: false, error: { code: ErrorCode.VALIDATION_ERROR, message: INVALID_INPUT_MESSAGE } });
        expect(mocks.plants.update).not.toHaveBeenCalled();
    });

    it("植物が無ければ NOT_FOUND（変えない）", async () => {
        const { db, mocks } = mockDb({ plant: null });

        await expect(updatePlant(db, actor, { plantId: 999, name: "パキラ" })).resolves.toEqual(notFound);
        expect(mocks.plants.update).not.toHaveBeenCalled();
    });

    // そのまま渡すと、小数は切り捨てた ID の植物に当たるか、生の SQL が DB の例外になっていた
    it.each([1.5, 0, 2_147_483_648])("ID として正しくない値（%s）なら、DB に問い合わせずに NOT_FOUND", async (plantId) => {
        const { db, mocks } = mockDb();

        await expect(updatePlant(db, actor, { plantId, name: "パキラ" })).resolves.toEqual(notFound);
        expect(mocks.plants.findUnique).not.toHaveBeenCalled();
        expect(mocks.$queryRaw).not.toHaveBeenCalled();
        expect(mocks.plants.update).not.toHaveBeenCalled();
    });

    it("名前がほかの植物と重なれば、ALREADY_EXISTS と、その植物の ID を返す（自分自身は除いて探す）", async () => {
        const { db, mocks } = mockDb({ lookups: [[{ id: 2, name: "パキラ" }]] });

        const result = await updatePlant(db, actor, { plantId: 1, name: "パキラ" });

        expect(result).toEqual({
            ok: false,
            error: { code: ErrorCode.ALREADY_EXISTS, message: "植物名が重複しています。", data: { plantId: 2 } },
        });
        const lookup = mocks.$queryRaw.mock.calls[0][0];
        expect(squish(lookup.sql)).toContain("and id <> ?");
        expect(lookup.values).toEqual(["パキラ", 1]);
        expect(mocks.plants.update).not.toHaveBeenCalled();
    });

    it("変えるときに一意インデックス違反（P2002）が出たら、ALREADY_EXISTS と既にある植物の ID を返す", async () => {
        const { db } = mockDb({
            lookups: [[], [{ id: 3, name: "パキラ" }]],
            update: () => Promise.reject(uniqueViolation()),
        });

        const result = await updatePlant(db, actor, { plantId: 1, name: "パキラ" });

        expect(result).toEqual({
            ok: false,
            error: { code: ErrorCode.ALREADY_EXISTS, message: "植物名が重複しています。", data: { plantId: 3 } },
        });
    });

    it("ほかの例外はそのまま投げる（通知は呼び出し側）", async () => {
        const error = new Error("DB に繋がらない");
        const { db } = mockDb({ update: () => Promise.reject(error) });

        await expect(updatePlant(db, actor, { plantId: 1, name: "パキラ" })).rejects.toBe(error);
    });
});

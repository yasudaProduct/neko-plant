import { describe, expect, it, vi } from "vitest";
import type { Db } from "@/core/db";
import { addPlant } from "@/core/plant/add-plant";
import { ErrorCode } from "@/core/result";
import { INVALID_INPUT_MESSAGE } from "@/core/validation";
import { actor, me, uniqueViolation, type RawQuery } from "./plant-fixtures";

/**
 * addPlant が使う db。$queryRaw は名前の正規化キーでの照合（重複判定）。
 * lookups を順に返す（既定は「重複なし」）
 */
function mockDb(options: { user?: unknown; lookups?: unknown[][]; create?: () => Promise<unknown> } = {}) {
    const $queryRaw = vi.fn<(query: RawQuery) => Promise<unknown[]>>().mockResolvedValue([]);
    for (const rows of options.lookups ?? []) {
        $queryRaw.mockResolvedValueOnce(rows);
    }
    const mocks = {
        public_users: {
            findUnique: vi.fn().mockResolvedValue("user" in options ? options.user : me),
        },
        plants: {
            create: vi.fn(options.create ?? (() => Promise.resolve({ id: 7 }))),
        },
        $queryRaw,
    };
    return { db: mocks as unknown as Db, mocks };
}

const duplicated = (plantId?: number) => ({
    ok: false,
    error: {
        code: ErrorCode.ALREADY_EXISTS,
        message: "植物名が重複しています。",
        ...(plantId === undefined ? {} : { data: { plantId } }),
    },
});

describe("addPlant", () => {
    it("植物を作り、その ID を返す", async () => {
        const { db, mocks } = mockDb();

        const result = await addPlant(db, actor, { name: "新しい植物" });

        expect(result).toEqual({ ok: true, value: { plantId: 7 } });
        expect(mocks.plants.create).toHaveBeenCalledWith({ data: { name: "新しい植物" }, select: { id: true } });
    });

    it("全角・半角カナ・連続空白を正規化して保存する（大文字小文字は保持）", async () => {
        const { db, mocks } = mockDb();

        await addPlant(db, actor, { name: "　Ｍｏｎｓｔｅｒａ　ﾃﾞﾘｼｵｰｻ " });

        // 表示名なので大文字は残し、表記だけ揃える
        // (期待値は plants_name_normalized_key の式を PG で評価した結果と一致)
        expect(mocks.plants.create).toHaveBeenCalledWith(expect.objectContaining({
            data: { name: "Monstera デリシオーサ" },
        }));
    });

    it.each([
        ["空", ""],
        ["空白だけ", "　  　"],
    ])("名前が%sなら VALIDATION_ERROR（作らない）", async (_label, name) => {
        const { db, mocks } = mockDb();

        const result = await addPlant(db, actor, { name });

        expect(result).toEqual({ ok: false, error: { code: ErrorCode.VALIDATION_ERROR, message: "植物の名前は必須です。" } });
        expect(mocks.$queryRaw).not.toHaveBeenCalled();
        expect(mocks.plants.create).not.toHaveBeenCalled();
    });

    it("名前は正規化したあとで50文字まで（51文字以上は VALIDATION_ERROR）", async () => {
        const { db, mocks } = mockDb();

        await expect(addPlant(db, actor, { name: ` ${"あ".repeat(50)} ` })).resolves.toMatchObject({ ok: true });

        const result = await addPlant(db, actor, { name: "あ".repeat(51) });

        expect(result).toEqual({
            ok: false,
            error: { code: ErrorCode.VALIDATION_ERROR, message: "植物の名前は50文字以内で入力してください。" },
        });
        expect(mocks.plants.create).toHaveBeenCalledTimes(1);
    });

    it("文字列でない名前は VALIDATION_ERROR（画面からは送られない）", async () => {
        const { db, mocks } = mockDb();

        const result = await addPlant(db, actor, { name: 123 } as never);

        expect(result).toEqual({ ok: false, error: { code: ErrorCode.VALIDATION_ERROR, message: INVALID_INPUT_MESSAGE } });
        expect(mocks.plants.create).not.toHaveBeenCalled();
    });

    it("正規化キーが同じ植物があれば、ALREADY_EXISTS と、その植物の ID を返す（作らない）", async () => {
        const { db, mocks } = mockDb({ lookups: [[{ id: 5, name: "Monstera" }]] });

        const result = await addPlant(db, actor, { name: "MONSTERA" });

        expect(result).toEqual(duplicated(5));
        // 照合はキー（小文字）で行う
        expect(mocks.$queryRaw.mock.calls[0][0].values).toEqual(["monstera"]);
        expect(mocks.plants.create).not.toHaveBeenCalled();
    });

    it("作るときに一意インデックス違反（P2002）が出たら、ALREADY_EXISTS と既にある植物の ID を返す", async () => {
        // 事前の照合のあとに、ほかの人が同じ名前の植物を足した（二度押し・同時登録）
        const { db } = mockDb({
            lookups: [[], [{ id: 9, name: "パキラ" }]],
            create: () => Promise.reject(uniqueViolation()),
        });

        await expect(addPlant(db, actor, { name: "パキラ" })).resolves.toEqual(duplicated(9));
    });

    it("一意インデックス違反のあとに植物が見つからなくても ALREADY_EXISTS（ID は付けない）", async () => {
        const { db } = mockDb({ create: () => Promise.reject(uniqueViolation()) });

        await expect(addPlant(db, actor, { name: "パキラ" })).resolves.toEqual(duplicated());
    });

    it("ほかの例外はそのまま投げる（通知は呼び出し側）", async () => {
        const error = new Error("DB に繋がらない");
        const { db } = mockDb({ create: () => Promise.reject(error) });

        await expect(addPlant(db, actor, { name: "パキラ" })).rejects.toBe(error);
    });

    it("ログインしたユーザーの行が無ければ AUTH_REQUIRED（作らない）", async () => {
        const { db, mocks } = mockDb({ user: null });

        const result = await addPlant(db, actor, { name: "パキラ" });

        expect(result).toEqual({ ok: false, error: { code: ErrorCode.AUTH_REQUIRED, message: "ユーザーが見つかりません。" } });
        expect(mocks.plants.create).not.toHaveBeenCalled();
    });
});

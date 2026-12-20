import { describe, expect, it } from "vitest";
import { deletePet } from "@/core/pet/delete-pet";
import { ErrorCode } from "@/core/result";
import { actor, mockPetDb } from "./pet-fixtures";

const petNotFound = { ok: false, error: { code: ErrorCode.NOT_FOUND, message: "飼い猫が見つかりません。" } };

describe("deletePet", () => {
    it("自分の猫を飼い主で絞って消し、飼い主の alias_id を返す", async () => {
        const { db, mocks } = mockPetDb();

        const result = await deletePet(db, actor, { petId: 3 });

        expect(result).toEqual({ ok: true, value: { aliasId: "taro" } });
        expect(mocks.pets.deleteMany).toHaveBeenCalledWith({ where: { id: 3, user_id: 7 } });
    });

    it("他人の猫と、もう無い猫（0件）は NOT_FOUND", async () => {
        const { db } = mockPetDb({ deletedCount: 0 });

        await expect(deletePet(db, actor, { petId: 4 })).resolves.toEqual(petNotFound);
    });

    it.each([
        ["小数", 3.5],
        ["0", 0],
        ["負の値", -1],
        ["integer を超える値", 2_147_483_648],
        ["数でない値", "3"],
    ])("ID が%sなら、DB に問い合わせずに NOT_FOUND", async (_label, petId) => {
        const { db, mocks } = mockPetDb();

        const result = await deletePet(db, actor, { petId } as never);

        expect(result).toEqual(petNotFound);
        expect(mocks.pets.deleteMany).not.toHaveBeenCalled();
    });

    it("ログインしたユーザーの行が無ければ AUTH_REQUIRED（消さない）", async () => {
        const { db, mocks } = mockPetDb({ user: null });

        const result = await deletePet(db, actor, { petId: 3 });

        expect(result).toEqual({ ok: false, error: { code: ErrorCode.AUTH_REQUIRED, message: "ユーザーが見つかりません。" } });
        expect(mocks.pets.deleteMany).not.toHaveBeenCalled();
    });
});

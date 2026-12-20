import { describe, expect, it } from "vitest";
import { updatePet } from "@/core/pet/update-pet";
import { ErrorCode } from "@/core/result";
import { INVALID_INPUT_MESSAGE } from "@/core/validation";
import { actor, mockPetDb, utcDate } from "./pet-fixtures";

const petNotFound = { ok: false, error: { code: ErrorCode.NOT_FOUND, message: "飼い猫が見つかりません。" } };

describe("updatePet", () => {
    it("自分の猫の名前・猫種・写真・性別・誕生日・年齢を変え、飼い主の alias_id を返す", async () => {
        const { db, mocks } = mockPetDb();

        const result = await updatePet(db, actor, {
            petId: 3,
            name: "ミケ",
            speciesId: 2,
            imagePath: "auth-7/pet_b.jpg",
            sex: "female",
            birthday: "2020-05-01",
            age: 6,
        });

        expect(result).toEqual({ ok: true, value: { aliasId: "taro" } });
        // 自分の猫か（飼い主で絞る）
        expect(mocks.pets.findFirst).toHaveBeenCalledWith({
            where: { id: 3, user_id: 7 },
            select: { id: true },
        });
        expect(mocks.neko.findUnique).toHaveBeenCalledWith({ where: { id: 2 }, select: { id: true } });
        // 書き込みも飼い主で絞る
        expect(mocks.pets.updateMany).toHaveBeenCalledWith({
            where: { id: 3, user_id: 7 },
            data: {
                name: "ミケ",
                neko_id: 2,
                sex: "female",
                birthday: utcDate(2020, 5, 1),
                age: 6,
                image: "auth-7/pet_b.jpg",
            },
        });
    });

    it("写真・性別・誕生日・年齢を省くと今の値のまま（写真の列は渡さず、ほかは undefined）", async () => {
        const { db, mocks } = mockPetDb();

        await updatePet(db, actor, { petId: 3, name: "ミケ", speciesId: 1 });

        const { data } = mocks.pets.updateMany.mock.calls[0][0];
        expect(data).toEqual({ name: "ミケ", neko_id: 1, sex: undefined, birthday: undefined, age: undefined });
        expect(data).not.toHaveProperty("image");
    });

    it("他人の猫と無い猫は NOT_FOUND（変えない）", async () => {
        const { db, mocks } = mockPetDb({ pet: null });

        const result = await updatePet(db, actor, { petId: 4, name: "ミケ", speciesId: 1 });

        expect(result).toEqual(petNotFound);
        expect(mocks.neko.findUnique).not.toHaveBeenCalled();
        expect(mocks.pets.updateMany).not.toHaveBeenCalled();
    });

    it.each([
        ["小数", 3.5],
        ["0", 0],
        ["integer を超える値", 2_147_483_648],
    ])("猫の ID が%sなら、DB に問い合わせずに NOT_FOUND", async (_label, petId) => {
        const { db, mocks } = mockPetDb();

        const result = await updatePet(db, actor, { petId, name: "ミケ", speciesId: 1 });

        expect(result).toEqual(petNotFound);
        expect(mocks.pets.findFirst).not.toHaveBeenCalled();
        expect(mocks.pets.updateMany).not.toHaveBeenCalled();
    });

    it("確かめてから保存するまでの間に消されていた（0件）なら NOT_FOUND", async () => {
        const { db } = mockPetDb({ updatedCount: 0 });

        await expect(updatePet(db, actor, { petId: 3, name: "ミケ", speciesId: 1 })).resolves.toEqual(petNotFound);
    });

    it("無い猫種は NOT_FOUND（変えない）", async () => {
        const { db, mocks } = mockPetDb({ neko: null });

        const result = await updatePet(db, actor, { petId: 3, name: "ミケ", speciesId: 999 });

        expect(result).toEqual({ ok: false, error: { code: ErrorCode.NOT_FOUND, message: "猫種が見つかりません。" } });
        expect(mocks.pets.updateMany).not.toHaveBeenCalled();
    });

    it("他人のフォルダの写真は VALIDATION_ERROR（変えない）", async () => {
        const { db, mocks } = mockPetDb();

        const result = await updatePet(db, actor, { petId: 3, name: "ミケ", speciesId: 1, imagePath: "auth-8/pet_b.jpg" });

        expect(result).toEqual({ ok: false, error: { code: ErrorCode.VALIDATION_ERROR, message: "画像の指定が不正です。" } });
        expect(mocks.pets.updateMany).not.toHaveBeenCalled();
    });

    it.each([
        ["無い日付", { birthday: "2020/02/31" }, "誕生日の日付が正しくありません。"],
        ["小数の年齢", { age: 2.5 }, "年齢は0以上の整数で入力してください。"],
        ["名前が空", { name: "" }, "猫の名前は1〜50文字で入力してください。"],
        ["数でない猫の ID", { petId: "3" }, INVALID_INPUT_MESSAGE],
    ])("%sなら VALIDATION_ERROR（猫を読まず、変えない）", async (_label, overrides, message) => {
        const { db, mocks } = mockPetDb();

        const result = await updatePet(db, actor, { petId: 3, name: "ミケ", speciesId: 1, ...overrides } as never);

        expect(result).toEqual({ ok: false, error: { code: ErrorCode.VALIDATION_ERROR, message } });
        expect(mocks.pets.findFirst).not.toHaveBeenCalled();
        expect(mocks.pets.updateMany).not.toHaveBeenCalled();
    });

    it("ログインしたユーザーの行が無ければ AUTH_REQUIRED（変えない）", async () => {
        const { db, mocks } = mockPetDb({ user: null });

        const result = await updatePet(db, actor, { petId: 3, name: "ミケ", speciesId: 1 });

        expect(result).toEqual({ ok: false, error: { code: ErrorCode.AUTH_REQUIRED, message: "ユーザーが見つかりません。" } });
        expect(mocks.pets.updateMany).not.toHaveBeenCalled();
    });
});

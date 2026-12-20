import { describe, expect, it } from "vitest";
import { addPet } from "@/core/pet/add-pet";
import { ErrorCode } from "@/core/result";
import { actor, mockPetDb, utcDate } from "./pet-fixtures";

const validationError = (message: string) => ({ ok: false, error: { code: ErrorCode.VALIDATION_ERROR, message } });
const speciesNotFound = { ok: false, error: { code: ErrorCode.NOT_FOUND, message: "猫種が見つかりません。" } };

describe("addPet", () => {
    it("名前・猫種・写真・性別・誕生日・年齢を自分の猫として作り、猫の ID と飼い主の alias_id を返す", async () => {
        const { db, mocks } = mockPetDb();

        const result = await addPet(db, actor, {
            name: "ミケ",
            speciesId: 1,
            imagePath: "auth-7/pet_a.jpg",
            sex: "female",
            birthday: "2020/05/01",
            age: 6,
        });

        expect(result).toEqual({ ok: true, value: { petId: 3, aliasId: "taro" } });
        expect(mocks.neko.findUnique).toHaveBeenCalledWith({ where: { id: 1 }, select: { id: true } });
        expect(mocks.pets.create).toHaveBeenCalledWith({
            data: {
                user_id: 7,
                name: "ミケ",
                neko_id: 1,
                image: "auth-7/pet_a.jpg",
                sex: "female",
                birthday: utcDate(2020, 5, 1),
                age: 6,
            },
            select: { id: true },
        });
    });

    it("名前と猫種だけでも作れる（写真なし。性別・誕生日・年齢は入れない）", async () => {
        const { db, mocks } = mockPetDb();

        await addPet(db, actor, { name: "クロ", speciesId: 1 });

        expect(mocks.pets.create.mock.calls[0][0].data).toEqual({
            user_id: 7,
            name: "クロ",
            neko_id: 1,
            image: null,
            sex: undefined,
            birthday: undefined,
            age: undefined,
        });
    });

    it.each([
        ["YYYY-MM-DD", "2020-05-01", utcDate(2020, 5, 1)],
        ["うるう年の2月29日", "2020/02/29", utcDate(2020, 2, 29)],
        ["空の文字列（入れないのと同じ）", "", undefined],
    ])("誕生日は %s も受け付ける", async (_label, birthday, expected) => {
        const { db, mocks } = mockPetDb();

        await addPet(db, actor, { name: "ミケ", speciesId: 1, birthday });

        expect(mocks.pets.create.mock.calls[0][0].data.birthday).toEqual(expected);
    });

    it("サーバーのタイムゾーンが UTC でなくても、誕生日はその日の 0 時（UTC）にする（日付の列に前の日が入らない）", async () => {
        const originalTz = process.env.TZ;
        process.env.TZ = "Asia/Tokyo";
        try {
            // タイムゾーンが切り替わっていること（同じ日の 0 時でも、日本時間と UTC で違う時刻になる）
            expect(new Date(2020, 4, 1).getTime()).not.toBe(Date.UTC(2020, 4, 1));
            const { db, mocks } = mockPetDb();

            await addPet(db, actor, { name: "ミケ", speciesId: 1, birthday: "2020/05/01" });

            expect(mocks.pets.create.mock.calls[0][0].data.birthday).toEqual(utcDate(2020, 5, 1));
        } finally {
            if (originalTz === undefined) {
                delete process.env.TZ;
            } else {
                process.env.TZ = originalTz;
            }
        }
    });

    it("年齢 0 も保存する", async () => {
        const { db, mocks } = mockPetDb();

        await addPet(db, actor, { name: "ミケ", speciesId: 1, age: 0 });

        expect(mocks.pets.create.mock.calls[0][0].data.age).toBe(0);
    });

    it.each([
        ["名前が空", { name: "" }, "猫の名前は1〜50文字で入力してください。"],
        ["名前が51文字", { name: "あ".repeat(51) }, "猫の名前は1〜50文字で入力してください。"],
        ["無い日付（2020/02/31）", { birthday: "2020/02/31" }, "誕生日の日付が正しくありません。"],
        ["うるう年でない年の2月29日", { birthday: "2021/02/29" }, "誕生日の日付が正しくありません。"],
        ["形式が違う誕生日", { birthday: "2020.05.01" }, "誕生日は YYYY/MM/DD 形式で入力してください。"],
        ["区切りがそろっていない誕生日", { birthday: "2020/05-01" }, "誕生日は YYYY/MM/DD 形式で入力してください。"],
        ["小数の年齢", { age: 1.5 }, "年齢は0以上の整数で入力してください。"],
        ["負の年齢", { age: -1 }, "年齢は0以上の整数で入力してください。"],
        ["integer を超える年齢", { age: 2_147_483_648 }, "年齢が大きすぎます。"],
        ["無い性別", { sex: "other" }, "性別の指定が不正です。"],
        ["数でない猫種", { speciesId: "1" }, "猫種を選択してください。"],
        ["文字列でない写真", { imagePath: 1 }, "画像の指定が不正です。"],
    ])("%sなら VALIDATION_ERROR（猫種を読まず、作らない）", async (_label, overrides, message) => {
        const { db, mocks } = mockPetDb();

        const result = await addPet(db, actor, { name: "ミケ", speciesId: 1, ...overrides } as never);

        expect(result).toEqual(validationError(message));
        expect(mocks.neko.findUnique).not.toHaveBeenCalled();
        expect(mocks.pets.create).not.toHaveBeenCalled();
    });

    it.each([
        ["他人のフォルダ", "auth-8/pet_a.jpg"],
        ["フォルダの外を指す", "auth-7/../auth-8/pet_a.jpg"],
    ])("%sの写真は VALIDATION_ERROR（作らない）", async (_label, imagePath) => {
        const { db, mocks } = mockPetDb();

        const result = await addPet(db, actor, { name: "ミケ", speciesId: 1, imagePath });

        expect(result).toEqual(validationError("画像の指定が不正です。"));
        expect(mocks.pets.create).not.toHaveBeenCalled();
    });

    it.each([
        ["小数", 1.5],
        ["0", 0],
        ["integer を超える値", 2_147_483_648],
    ])("猫種の ID が%sなら、DB に問い合わせずに NOT_FOUND", async (_label, speciesId) => {
        const { db, mocks } = mockPetDb();

        const result = await addPet(db, actor, { name: "ミケ", speciesId });

        expect(result).toEqual(speciesNotFound);
        expect(mocks.neko.findUnique).not.toHaveBeenCalled();
        expect(mocks.pets.create).not.toHaveBeenCalled();
    });

    it("無い猫種は NOT_FOUND（作らない）", async () => {
        const { db, mocks } = mockPetDb({ neko: null });

        const result = await addPet(db, actor, { name: "ミケ", speciesId: 999 });

        expect(result).toEqual(speciesNotFound);
        expect(mocks.pets.create).not.toHaveBeenCalled();
    });

    it("ログインしたユーザーの行が無ければ AUTH_REQUIRED（作らない）", async () => {
        const { db, mocks } = mockPetDb({ user: null });

        const result = await addPet(db, actor, { name: "ミケ", speciesId: 1 });

        expect(result).toEqual({ ok: false, error: { code: ErrorCode.AUTH_REQUIRED, message: "ユーザーが見つかりません。" } });
        expect(mocks.pets.create).not.toHaveBeenCalled();
    });
});

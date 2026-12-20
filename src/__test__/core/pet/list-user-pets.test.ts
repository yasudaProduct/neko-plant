import { describe, expect, it, vi } from "vitest";
import type { Db } from "@/core/db";
import { listUserPets } from "@/core/pet/list-user-pets";

const zasshu = { id: 1, name: "雑種" };

function mockDb(pets: unknown[]) {
    const findMany = vi.fn().mockResolvedValue(pets);
    const db = { pets: { findMany } } as unknown as Db;
    return { db, findMany };
}

describe("listUserPets", () => {
    it("ユーザーの猫を登録の順に読み、名前・写真・猫種（ID と名前）だけを返す", async () => {
        const { db, findMany } = mockDb([
            { id: 3, name: "ミケ", image: "auth-7/pet_a.jpg", neko: zasshu },
            { id: 4, name: "クロ", image: null, neko: { id: 2, name: "黒猫" } },
        ]);

        await expect(listUserPets(db, { userId: 7 })).resolves.toEqual([
            { id: 3, name: "ミケ", imagePath: "auth-7/pet_a.jpg", neko: zasshu },
            { id: 4, name: "クロ", imagePath: undefined, neko: { id: 2, name: "黒猫" } },
        ]);
        expect(findMany).toHaveBeenCalledWith({
            where: { user_id: 7 },
            // 性別・誕生日・年齢は読まない。猫種も ID と名前だけ
            select: { id: true, name: true, image: true, neko: { select: { id: true, name: true } } },
            orderBy: { id: "asc" },
        });
    });

    it("性別・誕生日・年齢や猫種のほかの列は、返す値に入れない", async () => {
        // select で読まない列が、仮に行に入っていても返さない
        const { db } = mockDb([
            {
                id: 3,
                name: "ミケ",
                image: "",
                neko: { ...zasshu, image: "neko.png", created_at: new Date() },
                sex: "female",
                birthday: new Date("2020-05-01"),
                age: 6,
                user_id: 7,
            },
        ]);

        const [pet] = await listUserPets(db, { userId: 7 });

        expect(pet).toEqual({ id: 3, name: "ミケ", imagePath: undefined, neko: zasshu });
        expect(Object.keys(pet).sort()).toEqual(["id", "imagePath", "name", "neko"]);
    });

    it("猫がいなければ空を返す", async () => {
        const { db } = mockDb([]);

        await expect(listUserPets(db, { userId: 7 })).resolves.toEqual([]);
    });

    it.each([0, -1, 1.5, 2147483648, Number.NaN])("ID として正しくない値 (%s) なら、DB に問い合わせずに空を返す", async (userId) => {
        const { db, findMany } = mockDb([{ id: 3, name: "ミケ", image: null, neko: zasshu }]);

        await expect(listUserPets(db, { userId })).resolves.toEqual([]);
        expect(findMany).not.toHaveBeenCalled();
    });
});

import { describe, expect, it, vi } from "vitest";
import type { Db } from "@/core/db";
import { listMyPets } from "@/core/pet/list-my-pets";

const zasshu = { id: 1, name: "雑種" };
const actor = { authId: "auth-7" };

function mockDb(pets: unknown[]) {
    const findMany = vi.fn().mockResolvedValue(pets);
    const db = { pets: { findMany } } as unknown as Db;
    return { db, findMany };
}

describe("listMyPets", () => {
    it("auth_id で本人の猫だけを登録の順に読み、性別・誕生日・年齢も返す", async () => {
        const birthday = new Date("2020-05-01T00:00:00Z");
        const { db, findMany } = mockDb([
            { id: 3, name: "ミケ", image: "auth-7/pet_a.jpg", neko: zasshu, sex: "female", birthday, age: 6 },
        ]);

        await expect(listMyPets(db, actor)).resolves.toEqual([
            { id: 3, name: "ミケ", imagePath: "auth-7/pet_a.jpg", neko: zasshu, sex: "female", birthday, age: 6 },
        ]);
        expect(findMany).toHaveBeenCalledWith({
            where: { users: { auth_id: "auth-7" } },
            select: {
                id: true,
                name: true,
                image: true,
                neko: { select: { id: true, name: true } },
                sex: true,
                birthday: true,
                age: true,
            },
            orderBy: { id: "asc" },
        });
    });

    it("写真・性別・誕生日・年齢が無ければ undefined にする（写真の空文字も写真なしにする）", async () => {
        const { db } = mockDb([
            { id: 4, name: "クロ", image: "", neko: zasshu, sex: null, birthday: null, age: null },
        ]);

        await expect(listMyPets(db, actor)).resolves.toEqual([
            { id: 4, name: "クロ", imagePath: undefined, neko: zasshu, sex: undefined, birthday: undefined, age: undefined },
        ]);
    });

    it("年齢の 0 はそのまま返す", async () => {
        const { db } = mockDb([
            { id: 5, name: "チビ", image: null, neko: zasshu, sex: "male", birthday: null, age: 0 },
        ]);

        const [pet] = await listMyPets(db, actor);

        expect(pet.age).toBe(0);
    });

    it("猫がいなければ空を返す", async () => {
        const { db } = mockDb([]);

        await expect(listMyPets(db, actor)).resolves.toEqual([]);
    });
});

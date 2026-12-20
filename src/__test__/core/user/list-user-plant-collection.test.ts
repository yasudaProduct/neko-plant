import { describe, expect, it, vi } from "vitest";
import type { Db } from "@/core/db";
import { listUserPlantCollection } from "@/core/user/list-user-plant-collection";

const latest = new Date("2026-07-01T09:00:00Z");
const older = new Date("2026-06-01T09:00:00Z");

/** 植物ごとの集計の行（新しい順。$queryRaw が返す形） */
const groupedRows = [
    { plant_id: 5, post_count: BigInt(3), cat_count: BigInt(2), latest },
    { plant_id: 8, post_count: BigInt(1), cat_count: BigInt(0), latest: older },
];

/** 植物の名前と、いちばん新しい投稿の写真（plants.findMany が返す形。並びは集計と違ってよい） */
const plantRows = [
    { id: 8, name: "モンステラ", post_plants: [{ posts: { post_images: [] } }] },
    { id: 5, name: "パキラ", post_plants: [{ posts: { post_images: [{ image_url: "auth-7/10/1_a.png" }] } }] },
];

function mockDb(grouped: unknown[] = groupedRows, plants: unknown[] = plantRows) {
    const mocks = {
        $queryRaw: vi.fn().mockResolvedValue(grouped),
        plants: { findMany: vi.fn().mockResolvedValue(plants) },
    };
    return { db: mocks as unknown as Db, mocks };
}

describe("listUserPlantCollection", () => {
    it("植物ごとに投稿の数・猫の数・最新の写真をまとめ、集計の並び（新しい順）で返す", async () => {
        const { db } = mockDb();

        await expect(listUserPlantCollection(db, { userId: 7 })).resolves.toEqual([
            { plantId: 5, plantName: "パキラ", mainImagePath: "auth-7/10/1_a.png", postCount: 3, catCount: 2, latestPostAt: latest },
            { plantId: 8, plantName: "モンステラ", mainImagePath: undefined, postCount: 1, catCount: 0, latestPostAt: older },
        ]);
    });

    it("そのユーザーの投稿だけを、植物ごとに集計する（猫は pet_id を重複なしで数える）", async () => {
        const { db, mocks } = mockDb();

        await listUserPlantCollection(db, { userId: 7 });

        const query = mocks.$queryRaw.mock.calls[0][0];
        expect(query.sql).toContain("WHERE po.user_id = ?");
        expect(query.values).toEqual([7]);
        expect(query.sql).toContain("COUNT(DISTINCT ppe.pet_id)");
        expect(query.sql).toContain("COUNT(DISTINCT ppl.post_id)");
        expect(query.sql).toContain("GROUP BY ppl.plant_id");
        expect(query.sql).toContain("ORDER BY latest DESC");
    });

    it("写真は、植物ごとに、そのユーザーのいちばん新しい投稿の1枚目を読む", async () => {
        const { db, mocks } = mockDb();

        await listUserPlantCollection(db, { userId: 7 });

        expect(mocks.plants.findMany).toHaveBeenCalledWith({
            where: { id: { in: [5, 8] } },
            select: {
                id: true,
                name: true,
                post_plants: {
                    where: { posts: { user_id: 7 } },
                    orderBy: { posts: { created_at: "desc" } },
                    take: 1,
                    select: {
                        posts: {
                            select: {
                                post_images: {
                                    orderBy: { order: "asc" },
                                    take: 1,
                                    select: { image_url: true },
                                },
                            },
                        },
                    },
                },
            },
        });
    });

    it("集計のあとに植物が消えていたら、名前は空にし、写真は無しにする", async () => {
        const { db } = mockDb([groupedRows[0]], []);

        await expect(listUserPlantCollection(db, { userId: 7 })).resolves.toEqual([
            { plantId: 5, plantName: "", mainImagePath: undefined, postCount: 3, catCount: 2, latestPostAt: latest },
        ]);
    });

    it("写真のパスが空文字なら写真は無しにする。最新の日時が無ければ 1970-01-01 にする", async () => {
        const { db } = mockDb(
            [{ plant_id: 5, post_count: BigInt(1), cat_count: BigInt(1), latest: null }],
            [{ id: 5, name: "パキラ", post_plants: [{ posts: { post_images: [{ image_url: "" }] } }] }],
        );

        const [item] = await listUserPlantCollection(db, { userId: 7 });

        expect(item.mainImagePath).toBeUndefined();
        expect(item.latestPostAt).toEqual(new Date(0));
    });

    it("投稿が無ければ、植物を読まずに空を返す", async () => {
        const { db, mocks } = mockDb([]);

        await expect(listUserPlantCollection(db, { userId: 7 })).resolves.toEqual([]);
        expect(mocks.plants.findMany).not.toHaveBeenCalled();
    });

    it.each([0, -1, 1.5, 2147483648, Number.NaN])("ID として正しくない値 (%s) なら、DB に問い合わせずに空を返す", async (userId) => {
        const { db, mocks } = mockDb();

        await expect(listUserPlantCollection(db, { userId })).resolves.toEqual([]);
        expect(mocks.$queryRaw).not.toHaveBeenCalled();
        expect(mocks.plants.findMany).not.toHaveBeenCalled();
    });
});

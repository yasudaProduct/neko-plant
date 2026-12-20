// 植物の一覧（list-plants.ts）と詳細（get-plant.ts）で共通の、植物の読み方と変換
import type { Prisma } from "../../generated/prisma/client";
import { countCoexistence, type PlantCoexistence } from "../coexistence/count-coexistence";
import type { Db } from "../db";
import type { PlantData } from "./types";

/** 植物を読むときの select。いちばん新しい投稿の1枚目の写真も読む（一覧と詳細の写真に使う） */
const plantSelect = {
    id: true,
    name: true,
    scientific_name: true,
    family: true,
    genus: true,
    species: true,
    post_plants: {
        select: {
            posts: {
                select: {
                    post_images: {
                        select: { image_url: true },
                        orderBy: { order: "asc" },
                        take: 1,
                    },
                },
            },
        },
        orderBy: { posts: { created_at: "desc" } },
        take: 1,
    },
} satisfies Prisma.plantsSelect;

type PlantRow = Prisma.plantsGetPayload<{ select: typeof plantSelect }>;

function toPlantData(row: PlantRow, coexistence: PlantCoexistence | undefined): PlantData {
    return {
        id: row.id,
        name: row.name,
        scientificName: row.scientific_name ?? undefined,
        family: row.family ?? undefined,
        genus: row.genus ?? undefined,
        species: row.species ?? undefined,
        mainImagePath: row.post_plants[0]?.posts.post_images[0]?.image_url,
        // 投稿のない植物は共存実績の集計に出てこないので 0 にする
        postCount: coexistence?.postCount ?? 0,
        catCount: coexistence?.catCount ?? 0,
    };
}

/**
 * 植物を、渡した ID の順に読む（共存実績と、いちばん新しい投稿の写真も付ける）。無い ID は飛ばす。
 * ID は呼び出し側で確かめておく（isId()。生の SQL に小数を渡すと DB の例外になるため）
 */
export async function findPlants(db: Db, plantIds: number[]): Promise<PlantData[]> {
    if (plantIds.length === 0) {
        return [];
    }

    const [rows, coexistence] = await Promise.all([
        db.plants.findMany({
            where: { id: { in: plantIds } },
            select: plantSelect,
        }),
        countCoexistence(db, plantIds),
    ]);

    const rowsById = new Map(rows.map((row) => [row.id, row]));

    return plantIds.flatMap((id) => {
        const row = rowsById.get(id);
        return row ? [toPlantData(row, coexistence.get(id))] : [];
    });
}

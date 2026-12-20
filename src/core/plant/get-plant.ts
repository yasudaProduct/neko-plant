import type { Db } from "../db";
import { isId } from "../id";
import { findPlants } from "./plant-data";
import type { PlantData } from "./types";

export type GetPlantInput = {
    plantId: number;
};

/**
 * 植物を1件返す（共存実績と、いちばん新しい投稿の写真も付ける）。ログインは要らない。
 * 無ければ null。ID として正しくない値（小数・integer の範囲外など）のときも、DB に問い合わせずに null
 */
export async function getPlant(db: Db, input: GetPlantInput): Promise<PlantData | null> {
    if (!isId(input.plantId)) {
        return null;
    }

    const [plant] = await findPlants(db, [input.plantId]);

    return plant ?? null;
}

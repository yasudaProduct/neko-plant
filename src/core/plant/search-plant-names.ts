import type { Db } from "../db";
import { clampSearchQuery } from "../pagination";
import { normalizePlantName } from "./plant-name";
import type { PlantNameMatch } from "./types";

/** 返す植物の上限 */
const MAX_PLANT_NAME_MATCHES = 20;

export type SearchPlantNamesInput = {
    /** 植物名の一部 */
    query: string;
};

/**
 * 名前にこの語を含む植物を返す（投稿画面で、写真に付ける植物を探す）。最大20件。ログインは要らない。
 * 公開の読み取りなので、空の語では全件を返さずに空を返す
 */
export async function searchPlantNames(db: Db, input: SearchPlantNamesInput): Promise<PlantNameMatch[]> {
    // 保存する名前と同じ正規化を掛けてから探す (全角英字・全角スペースで入力しても当たる)
    const query = normalizePlantName(clampSearchQuery(input.query));

    if (query === "") {
        return [];
    }

    return db.plants.findMany({
        where: {
            name: {
                contains: query,
                // 保存値は大文字小文字を保持するため 'monstera' で 'Monstera' を拾えるようにする。
                // ここが大文字小文字を区別すると、ユーザーは既存植物を見つけられず新規登録に進み、
                // plants_name_normalized_key で一意違反になる
                // (listPlants の ILIKE、投稿の検索（listPosts）の mode:"insensitive" と挙動を揃える)
                mode: "insensitive",
            },
        },
        select: { id: true, name: true },
        take: MAX_PLANT_NAME_MATCHES,
    });
}

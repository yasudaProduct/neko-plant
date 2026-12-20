import type { Db } from "../db";
import { normalizePlantName, plantNameKey } from "../plant/plant-name";
import { findPlantsByNameKeys } from "../plant/plant-name-query";
import type { PlantNameMatch } from "../plant/types";

/** 返す候補の最大数 */
export const MAX_IDENTIFIED_PLANTS = 5;

/** AI が挙げた植物の候補。既にある植物に当たれば matchedPlant が付く */
export type IdentifiedPlant = {
    /** 正規化した植物名 */
    name: string;
    /** 確からしさ（0〜1）。AI が数で返さなかったとき（NaN を含む）は undefined */
    confidence?: number;
    /** 正規化キーが一致した、既にある植物 */
    matchedPlant?: PlantNameMatch;
};

export type MatchIdentifiedPlantsInput = {
    /** AI の応答の JSON から取り出した候補。要素の形はまだ確かめていない */
    candidates: readonly unknown[];
};

/** 候補の1件を読む。オブジェクトでない、または名前が文字列でないものは null（捨てる） */
function readCandidate(entry: unknown): { name: string; confidence?: number } | null {
    if (typeof entry !== "object" || entry === null) {
        return null;
    }

    const { name, confidence } = entry as { name?: unknown; confidence?: unknown };
    if (typeof name !== "string") {
        return null;
    }

    return {
        name: normalizePlantName(name),
        confidence:
            typeof confidence === "number" && !Number.isNaN(confidence)
                ? Math.max(0, Math.min(1, confidence))
                : undefined,
    };
}

/**
 * AI が挙げた候補を整えて、既にある植物と突き合わせる。
 *
 * - 名前を正規化する。形のおかしい候補と、正規化して空になる名前は捨てる
 * - 同じ植物が複数写っていても、タグとしては1つなので、正規化キーで重複を除く（先勝ち）。
 *   DB の一意インデックスと同じ基準なので、大文字小文字だけが違う名前も1つにまとまる
 * - 先頭から MAX_IDENTIFIED_PLANTS 件に絞ってから、既にある植物を引く
 */
export async function matchIdentifiedPlants(
    db: Db,
    input: MatchIdentifiedPlantsInput,
): Promise<IdentifiedPlant[]> {
    const seenKeys = new Set<string>();
    const candidates: { name: string; confidence?: number }[] = [];

    for (const entry of input.candidates) {
        const candidate = readCandidate(entry);
        if (!candidate) {
            continue;
        }

        const key = plantNameKey(candidate.name);
        if (key.length === 0 || seenKeys.has(key)) {
            continue;
        }

        seenKeys.add(key);
        candidates.push(candidate);
        if (candidates.length === MAX_IDENTIFIED_PLANTS) {
            break;
        }
    }

    // 既にある植物との照合も正規化キーで行う。名前の完全一致だけで引くと、AI が 'monstera' と
    // 返したときに既存の 'Monstera' に当たらず、画面に誤った「新規」バッジが出てしまう
    const matches = await findPlantsByNameKeys(db, candidates.map((candidate) => candidate.name));

    return candidates.map((candidate) => ({
        name: candidate.name,
        confidence: candidate.confidence,
        matchedPlant: matches.get(plantNameKey(candidate.name)),
    }));
}

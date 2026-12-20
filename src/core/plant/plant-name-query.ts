import { Prisma } from "../../generated/prisma/client";
import type { Db } from "../db";
import { plantNameKey } from "./plant-name";
import type { PlantNameMatch } from "./types";

/**
 * 植物名の正規化キーで plants を引く。植物の追加・編集の重複判定と、AI 判定の候補と既存の植物の突き合わせで使う。
 *
 * DB の一意インデックス plants_name_normalized_key と同一の式を使う。
 * インデックスを使わせるには式が文字どおり一致する必要があるため、
 * '[[:space:]]+' などに書き換えないこと。
 *
 * 注: '\\s+' と2重に書く。タグ付きテンプレートでも cooked 側が使われ、
 *     '\s' は JS が 's' に潰してしまうため。
 *
 * （このファイルは以前 src/lib/plant-name-query.ts にあった。マイグレーションのコメントには古い場所が残っている）
 */
const PLANT_NAME_KEY_SQL = Prisma.sql`lower(btrim(regexp_replace(normalize(name, NFKC), '\\s+', ' ', 'g')))`;

/**
 * 正規化キーが一致する植物を1件返す。無ければ undefined。
 * excludeId は編集のときの自分自身（自分とは重複しない）。ID として正しい値を渡す（呼び出し側で isId() を確かめておく）
 */
export async function findPlantByNameKey(
    db: Db,
    name: string,
    excludeId?: number,
): Promise<PlantNameMatch | undefined> {
    const key = plantNameKey(name);
    if (key.length === 0) {
        return undefined;
    }

    const rows = await db.$queryRaw<PlantNameMatch[]>(Prisma.sql`
        select id, name
          from public.plants
         where ${PLANT_NAME_KEY_SQL} = ${key}
           ${excludeId != null ? Prisma.sql`and id <> ${excludeId}` : Prisma.empty}
         limit 1
    `);

    return rows[0];
}

/** 複数の名前を正規化キーで一括照合する (キー -> 植物) */
export async function findPlantsByNameKeys(
    db: Db,
    names: string[],
): Promise<Map<string, PlantNameMatch>> {
    // Prisma.join は空配列で throw するため early return が必須
    const keys = [...new Set(names.map(plantNameKey))].filter((key) => key.length > 0);
    if (keys.length === 0) {
        return new Map();
    }

    const rows = await db.$queryRaw<(PlantNameMatch & { name_key: string })[]>(Prisma.sql`
        select id, name, ${PLANT_NAME_KEY_SQL} as name_key
          from public.plants
         where ${PLANT_NAME_KEY_SQL} in (${Prisma.join(keys)})
    `);

    return new Map(rows.map((row) => [row.name_key, { id: row.id, name: row.name }]));
}

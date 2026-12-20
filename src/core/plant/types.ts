// 植物の型（core が返す形）。
// 写真は Storage の中のパスで返し、URL にするのは呼び出し側で行う。web は src/actions/plant-action.ts で公開 URL にする。
// ブラウザ向けのコンポーネントからも読まれうるので、DB を使うコードを import しない（型だけを読む）

/** 並び順: 共存実績（ユニークな猫の数） / 投稿数 / 名前 */
export type PlantSortBy = "cats" | "posts" | "name";

/** 絞り込み: 全て / 共存実績あり / 情報なし（ポジティブリスト方式） */
export type PlantFilter = "all" | "proven" | "noinfo";

export type PlantData = {
    id: number;
    name: string;
    /** 学名 */
    scientificName?: string;
    /** 科 */
    family?: string;
    /** 属 */
    genus?: string;
    /** 種 */
    species?: string;
    /** いちばん新しい投稿の1枚目の写真。posts バケットの中のパス。投稿が無ければ無い */
    mainImagePath?: string;
    /** 投稿数 */
    postCount: number;
    /** 投稿に写っているユニークな猫の数（共存実績） */
    catCount: number;
};

/** 名前で探したときに返す植物（投稿画面の植物の検索、名前の重複判定） */
export type PlantNameMatch = {
    id: number;
    name: string;
};

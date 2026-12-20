// core が返す型（中身は src/core/plant/types.ts）。web からはここで読めるように再 export する
export type { PlantFilter, PlantNameMatch, PlantSortBy } from "@/core/plant/types";

/**
 * 画面に渡す植物。core の PlantData（src/core/plant/types.ts）の写真のパスを公開 URL にし、
 * 分類を今までの名前（scientific_name など）にしたもの（src/actions/plant-action.ts で変える）
 */
export type Plant = {
    id: number;
    name: string;
    mainImageUrl?: string;
    scientific_name?: string;
    family?: string;
    genus?: string;
    species?: string;
    /** 投稿数 */
    postCount: number;
    /** 投稿に紐づくユニークな猫の数 (共存実績) */
    catCount: number;
};

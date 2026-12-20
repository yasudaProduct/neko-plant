import type { PostPlant } from "@/core/post/types";
import { NekoSpecies } from "./neko";

// core が返す型（中身は src/core/）。web の import は今のまま使えるように再 export する
export type { PlantCoexistence } from "@/core/coexistence/count-coexistence";
export type { SiteStats } from "@/core/post/get-site-stats";
export type { UserStats } from "@/core/user/types";
export type { PostPlant };

export type PostUser = {
    aliasId: string;
    name: string;
    imageSrc?: string;
};

export type PostPet = {
    id: number;
    name: string;
    imageSrc?: string;
    neko?: NekoSpecies;
};

/**
 * 画面に渡す投稿。core の PostData（src/core/post/types.ts）の画像のパスを、
 * 公開 URL にしたもの（src/actions/post-action.ts で変える）
 */
export type Post = {
    id: number;
    comment?: string;
    createdAt: Date;
    imageUrls: string[];
    plants: PostPlant[];
    pets: PostPet[];
    user: PostUser;
    likeCount: number;
    likedByMe: boolean;
    isMine: boolean;
};

/**
 * 投稿から自動集計されるユーザーの植物コレクション。core の UserPlantCollectionItemData（src/core/user/types.ts）の
 * 写真のパスを、公開 URL にしたもの（src/actions/user-action.ts で変える）
 */
export type UserPlantCollectionItem = {
    plantId: number;
    plantName: string;
    mainImageUrl?: string;
    postCount: number;
    catCount: number;
    latestPostAt: Date;
};


// 投稿の型（core が返す形）。
// 画像は Storage の中のパスで返し、URL にするのは呼び出し側で行う。
// web は src/actions/post-action.ts で公開 URL にする。アプリ向けの縮小画像の URL の形は API v1 で決める。
// ブラウザ向けのコンポーネントからも読まれうるので、DB を使うコードを import しない（型だけを読む）
import type { NekoSpecies } from "../neko/list-neko-species";

export type PostPlant = {
    id: number;
    name: string;
    /** この植物と暮らすユニークな猫の数 (共存バッジ表示用) */
    catCount: number;
};

export type PostData = {
    id: number;
    comment?: string;
    createdAt: Date;
    /** 写真（表示順）。posts バケットの中のパス */
    imagePaths: string[];
    plants: PostPlant[];
    pets: {
        id: number;
        name: string;
        /** user_pets バケットの中のパス */
        imagePath?: string;
        neko?: NekoSpecies;
    }[];
    user: {
        aliasId: string;
        name: string;
        /** user_profiles バケットの中のパス */
        imagePath?: string;
    };
    likeCount: number;
    /** ログインしたユーザーがいいねしているか（未ログインなら false） */
    likedByMe: boolean;
    /** ログインしたユーザーの投稿か（未ログインなら false） */
    isMine: boolean;
};

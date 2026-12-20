// ユーザーの型（core が返す形）。
// 画像は Storage の中のパスで返し、URL にするのは呼び出し側で行う。web は src/actions/user-action.ts で公開 URL にする。
// ブラウザ向けのコンポーネントからも読まれうるので、DB を使うコードを import しない（型だけを置く）

/** ユーザーのプロフィール。auth_id（Supabase Auth のユーザー ID）は含めない */
export type UserProfileData = {
    /** public.users.id（投稿や猫の user_id） */
    id: number;
    aliasId: string;
    name: string;
    /** user_profiles バケットの中のパス */
    imagePath?: string;
    bio?: string;
    /** 見ているユーザー自身のプロフィールか（未ログインなら false） */
    isSelf: boolean;
};

/** プロフィールに出す集計 */
export type UserStats = {
    postCount: number;
    petCount: number;
    /** 投稿に付けた植物の数（重複なし） */
    plantCount: number;
};

/** 投稿から集計した、ユーザーの植物コレクションの1件 */
export type UserPlantCollectionItemData = {
    plantId: number;
    plantName: string;
    /** その植物を付けた、そのユーザーのいちばん新しい投稿の1枚目の写真。posts バケットの中のパス */
    mainImagePath?: string;
    /** その植物を付けた、そのユーザーの投稿の数 */
    postCount: number;
    /** その植物を付けた、そのユーザーの投稿に写っている猫の数（重複なし） */
    catCount: number;
    /** その植物を付けた、そのユーザーのいちばん新しい投稿の日時 */
    latestPostAt: Date;
};

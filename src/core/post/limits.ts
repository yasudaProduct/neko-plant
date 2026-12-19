// 投稿の上限。core の入力の検証と、web の投稿画面（src/app/posts/new/PostFlow.tsx）で同じ値を使う。
// ブラウザ向けのコンポーネントからも読むので、DB を使うコードを import しない

/** 投稿1件あたりの画像枚数上限 */
export const MAX_POST_IMAGES = 3;

/** 投稿1件あたりの植物タグ数上限 */
export const MAX_POST_PLANTS = 5;

/** 投稿1件あたりの猫タグ数上限 */
export const MAX_POST_PETS = 10;

/** 投稿コメントの文字数上限 */
export const MAX_POST_COMMENT_LENGTH = 500;

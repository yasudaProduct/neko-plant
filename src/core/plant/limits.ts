// 植物の上限。core の入力の検証と、web の画面（植物の登録 src/app/plants/new/、投稿画面 src/app/posts/new/）で同じ値を使う。
// ブラウザ向けのコンポーネントからも読むので、DB を使うコードを import しない

/** 植物名の文字数上限（正規化したあとの文字数で数える） */
export const MAX_PLANT_NAME_LENGTH = 50;

// 猫の上限。core の入力の検証と、web の猫の設定（src/app/settings/cats/）で同じ値を使う。
// ブラウザ向けのコンポーネントからも読むので、DB を使うコードを import しない

/** 猫の名前の文字数上限 */
export const MAX_PET_NAME_LENGTH = 50;

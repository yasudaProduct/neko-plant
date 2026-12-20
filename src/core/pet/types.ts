// 猫（飼い猫）の型（core が返す形）。
// 画像は Storage の中のパスで返し、URL にするのは呼び出し側で行う。web は src/actions/user-action.ts で公開 URL にする。
// ブラウザ向けのコンポーネントからも読まれうるので、DB を使うコードを import しない（型だけを読む）
import type { sex } from "../../generated/prisma/client";
import type { NekoSpecies } from "../neko/list-neko-species";

/** 猫の性別（DB の enum の sex。"male" か "female"） */
export type PetSex = sex;

/** だれに見せてもよい猫の情報（プロフィールに出す） */
export type PetData = {
    id: number;
    name: string;
    /** user_pets バケットの中のパス */
    imagePath?: string;
    neko: NekoSpecies;
};

/** 飼い主だけが読める猫の情報。性別・誕生日・年齢を含む */
export type MyPetData = PetData & {
    sex?: PetSex;
    birthday?: Date;
    age?: number;
};

import type { NekoSpecies } from "@/core/neko/list-neko-species";

// core が返す型は core に置き、ここから再 export する（今までの import のまま使えるように）
export type { NekoSpecies };

/**
 * 画面に渡す猫。core の PetData・MyPetData（src/core/pet/types.ts）の画像のパスを、
 * 公開 URL にしたもの（src/actions/user-action.ts で変える）。性別・誕生日・年齢は、飼い主に返すときだけ入る
 */
export type Pet = {
    id: number;
    name: string;
    sex?: SexType;
    age?: number;
    birthday?: Date;
    imageSrc?: string;
    neko: NekoSpecies;
};

export enum SexType {
    MALE = "male",
    FEMALE = "female",
}
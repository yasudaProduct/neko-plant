import type { NekoSpecies } from "@/core/neko/list-neko-species";

// core が返す型は core に置き、ここから再 export する（今までの import のまま使えるように）
export type { NekoSpecies };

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
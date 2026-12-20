// 公開の猫の一覧（list-user-pets.ts）と自分の猫の一覧（list-my-pets.ts）で共通の、猫の読み方と変換
import type { Prisma } from "../../generated/prisma/client";
import type { MyPetData, PetData } from "./types";

/** だれに見せてもよい項目だけを読む select。猫種は ID と名前だけ */
export const petSelect = {
    id: true,
    name: true,
    image: true,
    neko: { select: { id: true, name: true } },
} satisfies Prisma.petsSelect;

/** 飼い主が読む select。性別・誕生日・年齢も読む */
export const myPetSelect = {
    ...petSelect,
    sex: true,
    birthday: true,
    age: true,
} satisfies Prisma.petsSelect;

type PetRow = Prisma.petsGetPayload<{ select: typeof petSelect }>;
type MyPetRow = Prisma.petsGetPayload<{ select: typeof myPetSelect }>;

/** DB の行を、だれに見せてもよい猫の形に変える（性別・誕生日・年齢は入れない） */
export function toPetData(row: PetRow): PetData {
    return {
        id: row.id,
        name: row.name,
        // 空文字も「画像なし」として扱う（今までの表示と同じ）
        imagePath: row.image || undefined,
        neko: { id: row.neko.id, name: row.neko.name },
    };
}

/** DB の行を、飼い主が読む猫の形に変える */
export function toMyPetData(row: MyPetRow): MyPetData {
    return {
        ...toPetData(row),
        sex: row.sex ?? undefined,
        birthday: row.birthday ?? undefined,
        age: row.age ?? undefined,
    };
}

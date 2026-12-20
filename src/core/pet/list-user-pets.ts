import type { Db } from "../db";
import { isId } from "../id";
import { petSelect, toPetData } from "./pet-data";
import type { PetData } from "./types";

export type ListUserPetsInput = {
    /** public.users.id */
    userId: number;
};

/**
 * ユーザーの猫の一覧を、登録した順に返す（プロフィールに出す）。ログインは要らない。
 * だれに見せてもよい項目（名前・写真・猫種）だけを返し、性別・誕生日・年齢は返さない。
 * ID として正しくない値のときは、DB に問い合わせずに空にする
 */
export async function listUserPets(db: Db, input: ListUserPetsInput): Promise<PetData[]> {
    if (!isId(input.userId)) {
        return [];
    }

    const rows = await db.pets.findMany({
        where: { user_id: input.userId },
        select: petSelect,
        orderBy: { id: "asc" },
    });

    return rows.map(toPetData);
}

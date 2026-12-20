import type { Actor } from "../actor";
import type { Db } from "../db";
import { myPetSelect, toMyPetData } from "./pet-data";
import type { MyPetData } from "./types";

/**
 * ログインしたユーザーの猫の一覧を、登録した順に返す（猫の設定と、投稿で猫を選ぶ画面）。
 * 性別・誕生日・年齢も返す。返すのは本人の猫だけ（auth_id で絞る）。public.users の行が無ければ空
 */
export async function listMyPets(db: Db, actor: Actor): Promise<MyPetData[]> {
    const rows = await db.pets.findMany({
        where: { users: { auth_id: actor.authId } },
        select: myPetSelect,
        orderBy: { id: "asc" },
    });

    return rows.map(toMyPetData);
}

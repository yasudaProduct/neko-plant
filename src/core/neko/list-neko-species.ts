import type { Db } from "../db";

export type NekoSpecies = {
    id: number;
    name: string;
};

/** 猫種の一覧を名前の順で返す（猫を登録するときと、投稿を猫種で絞り込むときの選択肢） */
export async function listNekoSpecies(db: Db): Promise<NekoSpecies[]> {
    const nekoSpeciesData = await db.neko.findMany({
        select: {
            id: true,
            name: true,
        },
        orderBy: {
            name: "asc",
        },
    });

    return nekoSpeciesData.map((neko) => ({
        id: neko.id,
        name: neko.name,
    }));
}

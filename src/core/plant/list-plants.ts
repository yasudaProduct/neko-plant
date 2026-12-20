import { Prisma } from "../../generated/prisma/client";
import type { Db } from "../db";
import { clampPage, clampPageSize, clampSearchQuery, DEFAULT_PAGE_SIZE, MAX_PLANT_PAGE_SIZE } from "../pagination";
import { findPlants } from "./plant-data";
import { normalizePlantName } from "./plant-name";
import type { PlantData, PlantFilter, PlantSortBy } from "./types";

export type ListPlantsInput = {
    /** 名前にこの語を含む植物だけにする（大文字・小文字は区別しない） */
    query?: string;
    /** 並び順（既定は共存実績の多い順）。知らない値は名前の順にする */
    sortBy?: PlantSortBy;
    /** 絞り込み（既定は全て）。知らない値は全てにする */
    filter?: PlantFilter;
    /** 1 から数える。正しくない値は 1 にする */
    page?: number;
    /** 1ページの件数。1〜MAX_PLANT_PAGE_SIZE に丸める（既定は DEFAULT_PAGE_SIZE） */
    pageSize?: number;
};

export type PlantList = {
    plants: PlantData[];
    /** 絞り込みに当たる植物の総数（ページングに使う） */
    totalCount: number;
};

/**
 * 植物を探して並べる（図鑑、植物の一覧と検索、トップページ）。ログインは要らない。
 * 共存実績（ユニークな猫の数・投稿数）での絞り込みと並び替えが要るので、
 * ページに載せる植物の ID を生の SQL で選び、中身は findPlants() で読む2段構えにしている
 */
export async function listPlants(db: Db, input: ListPlantsInput): Promise<PlantList> {
    // 公開の読み取りなので、外から届く値を必ず丸める (DoS・DB例外対策)。
    // 検索語には保存する名前と同じ正規化も掛ける (全角英字・全角スペースで入力しても取りこぼさない)
    const query = normalizePlantName(clampSearchQuery(input.query));
    const page = clampPage(input.page ?? 1);
    const pageSize = clampPageSize(input.pageSize ?? DEFAULT_PAGE_SIZE, MAX_PLANT_PAGE_SIZE);
    const sortBy = input.sortBy ?? "cats";
    const filter = input.filter ?? "all";

    const searchCondition = query !== ""
        ? Prisma.sql`WHERE p.name ILIKE ${"%" + query + "%"}`
        : Prisma.empty;

    const havingCondition = filter === "proven"
        ? Prisma.sql`HAVING COUNT(DISTINCT ppe.pet_id) > 0`
        : filter === "noinfo"
            ? Prisma.sql`HAVING COUNT(DISTINCT ppe.pet_id) = 0`
            : Prisma.empty;

    const orderBy = sortBy === "cats"
        ? Prisma.sql`ORDER BY COUNT(DISTINCT ppe.pet_id) DESC, COUNT(DISTINCT ppl.post_id) DESC, p.name ASC`
        : sortBy === "posts"
            ? Prisma.sql`ORDER BY COUNT(DISTINCT ppl.post_id) DESC, COUNT(DISTINCT ppe.pet_id) DESC, p.name ASC`
            : Prisma.sql`ORDER BY p.name ASC`;

    const baseQuery = Prisma.sql`
        SELECT p.id
        FROM plants p
        LEFT JOIN post_plants ppl ON ppl.plant_id = p.id
        LEFT JOIN post_pets ppe ON ppe.post_id = ppl.post_id
        ${searchCondition}
        GROUP BY p.id
        ${havingCondition}
    `;

    const [countRows, idRows] = await Promise.all([
        db.$queryRaw<{ count: bigint }[]>(Prisma.sql`
            SELECT COUNT(*) AS count FROM (${baseQuery}) AS filtered
        `),
        db.$queryRaw<{ id: number }[]>(Prisma.sql`
            ${baseQuery}
            ${orderBy}
            LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}
        `),
    ]);

    const totalCount = countRows[0] ? Number(countRows[0].count) : 0;
    const pageIds = idRows.map((row) => Number(row.id));

    return {
        plants: await findPlants(db, pageIds),
        totalCount,
    };
}

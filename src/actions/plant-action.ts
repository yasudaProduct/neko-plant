"use server";

import { getPrisma } from "@/lib/prisma";
import { addPlant as addPlantCore } from "@/core/plant/add-plant";
import { deletePlant as deletePlantCore } from "@/core/plant/delete-plant";
import { getPlant as getPlantCore } from "@/core/plant/get-plant";
import { listPlants } from "@/core/plant/list-plants";
import { searchPlantNames } from "@/core/plant/search-plant-names";
import type { PlantData } from "@/core/plant/types";
import { updatePlant as updatePlantCore } from "@/core/plant/update-plant";
import { getActor, toActionResult } from "@/lib/core-adapter";
import { STORAGE_PATH } from "@/lib/const";
import { ActionErrorCode, ActionResult } from "@/types/common";
import type { Plant, PlantFilter, PlantNameMatch, PlantSortBy } from "@/types/plant";
import { reportError } from "@/lib/report-error";

// 中身は core（src/core/plant/）にある。ここでは、ログインしたユーザーを渡して core を呼ぶ。
// 読み取りは写真のパスを公開 URL に変えて返し、書き込みは想定外のエラーを通知する
// （doc/03-architecture/core.md）

/** core の植物（写真は Storage の中のパス）を、画面に渡す形（写真は公開 URL）に変える */
function toPlant(plant: PlantData): Plant {
    return {
        id: plant.id,
        name: plant.name,
        mainImageUrl: plant.mainImagePath ? STORAGE_PATH.POST + plant.mainImagePath : undefined,
        scientific_name: plant.scientificName,
        family: plant.family,
        genus: plant.genus,
        species: plant.species,
        postCount: plant.postCount,
        catCount: plant.catCount,
    };
}

/** 植物を並べる (トップページ、植物ページの「共存実績のある植物」) */
export async function getPlants(
    sortBy: PlantSortBy = "cats",
    page: number = 1,
    pageSize: number = 9,
    filter: PlantFilter = "all"
): Promise<{ plants: Plant[], totalCount: number }> {
    return searchPlants("", sortBy, page, pageSize, filter);
}

/** 植物を探して並べる (図鑑、植物の一覧と検索) */
export async function searchPlants(
    query: string,
    sortBy: PlantSortBy = "cats",
    page: number = 1,
    pageSize: number = 9,
    filter: PlantFilter = "all"
): Promise<{ plants: Plant[], totalCount: number }> {
    const { plants, totalCount } = await listPlants(getPrisma(), { query, sortBy, filter, page, pageSize });

    return { plants: plants.map(toPlant), totalCount };
}

/** 名前の一部で植物を探す (投稿画面で写真に付ける植物。最大20件) */
export async function searchPlantName(name: string): Promise<PlantNameMatch[]> {
    return searchPlantNames(getPrisma(), { query: name });
}

/** 植物を1件取得する (共存実績と、いちばん新しい投稿の写真を含む) */
export async function getPlant(id: number): Promise<Plant | undefined> {
    const plant = await getPlantCore(getPrisma(), { plantId: id });

    return plant ? toPlant(plant) : undefined;
}

/** 植物を図鑑に足す (ログインしていれば誰でも) */
export async function addPlant(name: string): Promise<ActionResult<{ plantId: number }>> {
    try {
        const actor = await getActor();
        if (!actor) {
            return { success: false, code: ActionErrorCode.AUTH_REQUIRED };
        }

        const result = await addPlantCore(getPrisma(), actor, { name });
        if (!result.ok) {
            // 名前が重なったときは、既にある植物の ID も返す (投稿画面と /plants/new が「こちら」リンクを出す)
            return toActionResult(result.error);
        }

        return { success: true, data: { plantId: result.value.plantId } };
    } catch (error) {
        reportError(error, { scope: "addPlant" });
        return { success: false, code: ActionErrorCode.INTERNAL_SERVER_ERROR, message: "植物の追加に失敗しました。" };
    }
}

/** 植物の名前と分類を変える (管理者のみ) */
export async function updatePlant(id: number, plant: { name: string, scientific_name?: string, family?: string, genus?: string, species?: string }): Promise<ActionResult<{ plantId: number }>> {
    try {
        const actor = await getActor();
        if (!actor) {
            return { success: false, code: ActionErrorCode.AUTH_REQUIRED };
        }

        // 外から直接呼ばれると plant が無いこともある。その形の検証は core に任せる (ここで例外にしない)
        const result = await updatePlantCore(getPrisma(), actor, {
            plantId: id,
            name: plant?.name,
            scientificName: plant?.scientific_name,
            family: plant?.family,
            genus: plant?.genus,
            species: plant?.species,
        });
        if (!result.ok) {
            return toActionResult(result.error);
        }

        return { success: true, data: { plantId: result.value.plantId } };
    } catch (error) {
        reportError(error, { scope: "updatePlant", plantId: id });
        return { success: false, code: ActionErrorCode.INTERNAL_SERVER_ERROR, message: "植物の更新に失敗しました。" };
    }
}

/** 植物を図鑑から消す (管理者のみ。投稿に付いたこの植物のタグも消える) */
export async function deletePlant(id: number): Promise<ActionResult> {
    try {
        const actor = await getActor();
        if (!actor) {
            return { success: false, code: ActionErrorCode.AUTH_REQUIRED };
        }

        const result = await deletePlantCore(getPrisma(), actor, { plantId: id });
        if (!result.ok) {
            return toActionResult(result.error);
        }

        return { success: true, title: "削除しました。" };
    } catch (error) {
        reportError(error, { scope: "deletePlant", plantId: id });
        return { success: false, code: ActionErrorCode.INTERNAL_SERVER_ERROR, message: "植物の削除に失敗しました。" };
    }
}

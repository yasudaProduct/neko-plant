"use server";

import { Pet, SexType } from "@/types/neko";
import { UserProfile } from "@/types/user";
import { UserPlantCollectionItem, UserStats } from "@/types/post";
import { STORAGE_PATH } from "@/lib/const";
import { addPet as addPetCore } from "@/core/pet/add-pet";
import { deletePet as deletePetCore } from "@/core/pet/delete-pet";
import { listMyPets } from "@/core/pet/list-my-pets";
import { listUserPets } from "@/core/pet/list-user-pets";
import type { MyPetData, PetData } from "@/core/pet/types";
import { updatePet as updatePetCore } from "@/core/pet/update-pet";
import { getMyProfile } from "@/core/user/get-my-profile";
import { getUserProfile as getUserProfileCore } from "@/core/user/get-user-profile";
import { getUserStats as getUserStatsCore } from "@/core/user/get-user-stats";
import { listUserPlantCollection } from "@/core/user/list-user-plant-collection";
import type { UserProfileData } from "@/core/user/types";
import { updateProfile } from "@/core/user/update-profile";
import { updateProfileImage } from "@/core/user/update-profile-image";
import { getActor, toActionResult } from "@/lib/core-adapter";
import { getPrisma } from "@/lib/prisma";
import { revalidatePath } from "next/cache";
import { ActionErrorCode, ActionResult } from "@/types/common";
import { reportError } from "@/lib/report-error";

// 中身は core（src/core/user/・src/core/pet/）にある。ここでは、ログインしたユーザーを渡して core を呼び、
// 読み取りは画像のパスを公開 URL に変えて返す。書き込みは、ページの再検証とエラーの通知をして ActionResult を返す
// （doc/03-architecture/core.md）

/** ログインしていないときの戻り値 */
const LOGIN_REQUIRED = {
    success: false,
    code: ActionErrorCode.AUTH_REQUIRED,
    message: "ログインが必要です。",
} as const satisfies ActionResult;

/** core のプロフィール（画像は Storage の中のパス）を、画面に渡す形（画像は公開 URL）に変える */
function toUserProfile(profile: UserProfileData): UserProfile {
    return {
        id: profile.id,
        aliasId: profile.aliasId,
        name: profile.name,
        imageSrc: profile.imagePath ? STORAGE_PATH.USER_PROFILE + profile.imagePath : undefined,
        bio: profile.bio,
        isSelf: profile.isSelf,
    };
}

/** core の猫（だれに見せてもよい項目だけ）を、画面に渡す形に変える */
function toPublicPet(pet: PetData): Pet {
    return {
        id: pet.id,
        name: pet.name,
        imageSrc: pet.imagePath ? STORAGE_PATH.USER_PET + pet.imagePath : undefined,
        neko: pet.neko,
    };
}

/** core の猫（飼い主が読む項目）を、画面に渡す形に変える */
function toMyPet(pet: MyPetData): Pet {
    return {
        ...toPublicPet(pet),
        sex: pet.sex as SexType | undefined,
        birthday: pet.birthday,
        age: pet.age,
    };
}

/** alias_id でプロフィールを取得する。isSelf はサーバー側で判定し、auth_id 自体は返さない (内部IDの露出を防ぐ) */
export async function getUserProfile(aliasId: string): Promise<UserProfile | undefined> {
    const actor = await getActor();
    const profile = await getUserProfileCore(getPrisma(), actor, { aliasId });

    return profile ? toUserProfile(profile) : undefined;
}

/** ログインしたユーザーのプロフィール。未ログイン、または public.users の行が無ければ undefined */
export async function getUserProfileByAuthId(): Promise<UserProfile | undefined> {
    const actor = await getActor();

    if (!actor) {
        return undefined;
    }

    // TODO public_usersのテーブルにデータがない場合は登録ページに飛ばしてもいい
    const profile = await getMyProfile(getPrisma(), actor);

    return profile ? toUserProfile(profile) : undefined;
}

/** 自分の飼い猫の一覧 (性別・誕生日・年齢を含む)。未ログインなら空。他人の猫は返さない */
export async function getMyPets(): Promise<Pet[]> {
    const actor = await getActor();

    if (!actor) {
        return [];
    }

    const pets = await listMyPets(getPrisma(), actor);

    return pets.map(toMyPet);
}

/**
 * 公開プロフィール用の飼い猫一覧。猫がいなければ undefined。
 * 表示に必要な項目のみ返す (sex/birthday/age は返さない。
 * Next.jsは未表示フィールドもクライアントへシリアライズするため、core で絞る)。
 */
export async function getPublicUserPets(userId: number): Promise<Pet[] | undefined> {
    const pets = await listUserPets(getPrisma(), { userId });

    return pets.length > 0 ? pets.map(toPublicPet) : undefined;
}

/** ログインしたユーザーのプロフィール（名前・ユーザーID・自己紹介）を変える。bio を省くと自己紹介は今のまま */
export async function updateUser(name: string, aliasId: string, bio?: string): Promise<ActionResult> {
    try {
        const actor = await getActor();
        if (!actor) {
            return LOGIN_REQUIRED;
        }

        const result = await updateProfile(getPrisma(), actor, { name, aliasId, bio });
        if (!result.ok) {
            return toActionResult(result.error);
        }

        revalidatePath(`/settings/profile`);
        // 公開プロフィールにも名前・自己紹介が表示されるためキャッシュを破棄する
        revalidatePath(`/${result.value.aliasId}`);

        return { success: true, message: "プロフィールを更新しました。" };
    } catch (error) {
        reportError(error, { scope: "updateUser" });
        return {
            success: false,
            code: ActionErrorCode.INTERNAL_SERVER_ERROR,
            message: "プロフィールの更新に失敗しました。",
        };
    }
}

/** クライアントが user_profiles バケットへ直接アップロード済みのパスを受け取る */
export async function updateUserImage(imagePath: string): Promise<ActionResult> {
    try {
        const actor = await getActor();
        if (!actor) {
            return LOGIN_REQUIRED;
        }

        const result = await updateProfileImage(getPrisma(), actor, { imagePath });
        if (!result.ok) {
            return toActionResult(result.error);
        }

        revalidatePath(`/settings/profile`);

        return { success: true, message: "プロフィール画像を変更しました。" };
    } catch (error) {
        reportError(error, { scope: "updateUserImage" });
        return {
            success: false,
            code: ActionErrorCode.INTERNAL_SERVER_ERROR,
            message: "プロフィール画像の変更に失敗しました。",
        };
    }
}

/** imagePath はクライアントが user_pets バケットへ直接アップロード済みのパス */
export async function addPet(name: string, speciesId: number, imagePath?: string, sex?: SexType, birthday?: string, age?: number): Promise<ActionResult<{ petId: number }>> {
    try {
        const actor = await getActor();
        if (!actor) {
            return LOGIN_REQUIRED;
        }

        const result = await addPetCore(getPrisma(), actor, { name, speciesId, imagePath, sex, birthday, age });
        if (!result.ok) {
            return toActionResult(result.error);
        }

        revalidatePath(`/${result.value.aliasId}`);

        return { success: true, data: { petId: result.value.petId } };
    } catch (error) {
        reportError(error, { scope: "addPet" });
        return {
            success: false,
            code: ActionErrorCode.INTERNAL_SERVER_ERROR,
            message: "猫の追加に失敗しました。",
        };
    }
}

/** imagePath はクライアントが user_pets バケットへ直接アップロード済みのパス。写真・性別・誕生日・年齢は、省くと今のまま */
export async function updatePet(petId: number, name: string, speciesId: number, imagePath?: string, sex?: SexType, birthday?: string, age?: number): Promise<ActionResult> {
    try {
        const actor = await getActor();
        if (!actor) {
            return LOGIN_REQUIRED;
        }

        const result = await updatePetCore(getPrisma(), actor, { petId, name, speciesId, imagePath, sex, birthday, age });
        if (!result.ok) {
            return toActionResult(result.error);
        }

        revalidatePath(`/${result.value.aliasId}`);

        return { success: true, message: "飼い猫を更新しました。" };
    } catch (error) {
        reportError(error, { scope: "updatePet", petId });
        return {
            success: false,
            code: ActionErrorCode.INTERNAL_SERVER_ERROR,
            message: "飼い猫を更新できませんでした。",
        };
    }
}

/** 自分の飼い猫を消す。猫を付けた投稿からは、猫のタグだけが外れる */
export async function deletePet(petId: number): Promise<ActionResult> {
    try {
        const actor = await getActor();
        if (!actor) {
            return LOGIN_REQUIRED;
        }

        const result = await deletePetCore(getPrisma(), actor, { petId });
        if (!result.ok) {
            return toActionResult(result.error);
        }

        revalidatePath(`/${result.value.aliasId}`);

        return { success: true, message: "飼い猫を削除しました。" };
    } catch (error) {
        reportError(error, { scope: "deletePet", petId });
        return {
            success: false,
            code: ActionErrorCode.INTERNAL_SERVER_ERROR,
            message: "飼い猫を削除できませんでした。",
        };
    }
}

/** 投稿から自動集計した「一緒に暮らしている植物」コレクションを取得する */
export async function getUserPlantCollection(userId: number): Promise<UserPlantCollectionItem[]> {
    const items = await listUserPlantCollection(getPrisma(), { userId });

    return items.map((item) => ({
        plantId: item.plantId,
        plantName: item.plantName,
        mainImageUrl: item.mainImagePath ? STORAGE_PATH.POST + item.mainImagePath : undefined,
        postCount: item.postCount,
        catCount: item.catCount,
        latestPostAt: item.latestPostAt,
    }));
}

/** プロフィールに表示する集計 (投稿数・猫数・植物数) を取得する */
export async function getUserStats(userId: number): Promise<UserStats> {
    return getUserStatsCore(getPrisma(), { userId });
}

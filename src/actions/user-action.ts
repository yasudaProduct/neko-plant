"use server";

import { Pet, SexType } from "@/types/neko";
import { UserProfile } from "@/types/user";
import { UserPlantCollectionItem, UserStats } from "@/types/post";
import { MAX_PET_NAME_LENGTH, MAX_USER_BIO_LENGTH, STORAGE_PATH } from "@/lib/const";
import { listMyPets } from "@/core/pet/list-my-pets";
import { listUserPets } from "@/core/pet/list-user-pets";
import type { MyPetData, PetData } from "@/core/pet/types";
import { isValidOwnedImagePath } from "@/core/storage-path";
import { getMyProfile } from "@/core/user/get-my-profile";
import { getUserProfile as getUserProfileCore } from "@/core/user/get-user-profile";
import { getUserStats as getUserStatsCore } from "@/core/user/get-user-stats";
import { listUserPlantCollection } from "@/core/user/list-user-plant-collection";
import type { UserProfileData } from "@/core/user/types";
import { getActor } from "@/lib/core-adapter";
import prisma, { getPrisma } from "@/lib/prisma";
import { createClient } from "@/lib/supabase/server";
import { pets } from "@/generated/prisma/client";
import { revalidatePath } from "next/cache";
import { ActionErrorCode, ActionResult } from "@/types/common";
import { reportError } from "@/lib/report-error";

// 読み取りの中身は core（src/core/user/・src/core/pet/）にある。ここでは、ログインしたユーザーを渡して core を呼び、
// 画像のパスを公開 URL に変えて返す（doc/03-architecture/core.md）。
// 書き込み（プロフィールの更新・猫の追加など）は、まだ Prisma を直接使っている（移行計画の 1-2d ② で core に移す）

/** プロフィールURL /{aliasId} と衝突するため予約する ID (すべて小文字で保持) */
const RESERVED_ALIAS_IDS = new Set([
    "admin", "api", "auth", "contact", "news", "plants", "posts",
    "privacy", "settings", "signin", "signup", "terms", "zukan",
]);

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

export async function updateUser(name: string, aliasId: string, bio?: string) {
    const supabase = await createClient();

    const {
        data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
        throw new Error("ユーザーが見つかりません。");
    }

    const userData = await prisma.public_users.findFirst({
        where: {
            auth_id: user.id,
        },
    });

    if (!userData) {
        throw new Error("ユーザーが見つかりません");
    }

    // 入力チェック
    if (name.length > 20) {
        throw new Error("名前は20文字以内で入力してください");
    }

    if (aliasId.length > 10) {
        throw new Error("ユーザーIDは10文字以内で入力してください");
    }

    if (!aliasId.match(/^[a-zA-Z]+$/)) {
        throw new Error("ユーザーIDは半角英字で入力してください");
    }

    // ルート名等と衝突する ID は不可 (プロフィールURL /{aliasId} が解決できなくなる・なりすまし防止)
    if (RESERVED_ALIAS_IDS.has(aliasId.toLowerCase())) {
        throw new Error("このユーザーIDは使用できません");
    }

    const trimmedBio = bio?.trim();
    if (trimmedBio && trimmedBio.length > MAX_USER_BIO_LENGTH) {
        throw new Error(`自己紹介は${MAX_USER_BIO_LENGTH}文字以内で入力してください`);
    }

    // 大文字小文字違いも含めて重複を拒否 (DB側にも lower(alias_id) の一意制約あり)
    const duplicated = await prisma.public_users.findFirst({
        where: {
            id: { not: userData.id },
            alias_id: { equals: aliasId, mode: "insensitive" },
        },
        select: { id: true },
    });
    if (duplicated) {
        throw new Error("このユーザーIDは既に使用されています");
    }

    // ユーザー情報を更新 (bio は引数で渡されたときだけ更新し、省略時は既存値を保持する)
    await prisma.public_users.update({
        where: {
            id: userData.id,
        },
        data: {
            name: name,
            alias_id: aliasId,
            ...(bio !== undefined ? { bio: trimmedBio || null } : {}),
        },
    });

    revalidatePath(`/settings/profile`);
    // 公開プロフィールにも名前・自己紹介が表示されるためキャッシュを破棄する
    revalidatePath(`/${aliasId}`);
}

/** クライアントが user_profiles バケットへ直接アップロード済みのパスを受け取る */
export async function updateUserImage(imagePath: string) {
    const supabase = await createClient();

    const {
        data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
        throw new Error("ユーザーが見つかりません");
    }

    const userData = await prisma.public_users.findFirst({
        where: {
            auth_id: user.id,
        },
    });

    if (!userData) {
        throw new Error("ユーザーが見つかりません");
    }

    if (!isValidOwnedImagePath(imagePath, userData.auth_id)) {
        throw new Error("画像の指定が不正です");
    }

    await prisma.public_users.update({
        where: {
            id: userData.id,
        },
        data: {
            image: imagePath,
        },
    });

    revalidatePath(`/settings/profile`);

}

/** imagePath はクライアントが user_pets バケットへ直接アップロード済みのパス */
export async function addPet(name: string, speciesId: number, imagePath?: string, sex?: SexType, birthday?: string, age?: number): Promise<ActionResult<{ petId: number }>> {
    const supabase = await createClient();
    const {
        data: { user } } = await supabase.auth.getUser();

    if (!user) {
        return {
            success: false,
            code: ActionErrorCode.AUTH_REQUIRED,
            message: "ユーザーが見つかりません",
        };
    }

    const userData = await prisma.public_users.findFirst({
        where: {
            auth_id: user.id,
        },
    });

    // TODO userIdを取得するのめんどくさくない？ authIdをpublic_usersの主キーにした方がいい？

    if (!userData) {
        return {
            success: false,
            code: ActionErrorCode.AUTH_REQUIRED,
            message: "ユーザーが見つかりません",
        };
    }

    if (!name || name.length > MAX_PET_NAME_LENGTH) {
        return {
            success: false,
            code: ActionErrorCode.VALIDATION_ERROR,
            message: `猫の名前は1〜${MAX_PET_NAME_LENGTH}文字で入力してください`,
        };
    }

    if (imagePath && !isValidOwnedImagePath(imagePath, userData.auth_id)) {
        return {
            success: false,
            code: ActionErrorCode.VALIDATION_ERROR,
            message: "画像の指定が不正です",
        };
    }

    try {
        const pet = await prisma.pets.create({
            data: {
                name: name,
                neko_id: speciesId,
                user_id: userData.id,
                sex: sex as SexType,
                age: age,
                birthday: birthday ? new Date(birthday) : undefined,
                image: imagePath,
            } as pets,
        });

        revalidatePath(`/${userData.alias_id}`);
        return { success: true, data: { petId: pet.id } };
    } catch (error) {
        reportError(error, { scope: "addPet" });
        return {
            success: false,
            code: ActionErrorCode.INTERNAL_SERVER_ERROR,
            message: "猫の追加に失敗しました",
        };
    }
}

/** imagePath はクライアントが user_pets バケットへ直接アップロード済みのパス */
export async function updatePet(petId: number, name: string, speciesId: number, imagePath?: string, sex?: SexType, birthday?: string, age?: number): Promise<ActionResult> {
    const supabase = await createClient();
    const {
        data: { user } } = await supabase.auth.getUser();

    if (!user) {
        return {
            success: false,
            code: ActionErrorCode.AUTH_REQUIRED,
            message: "ユーザーが見つかりません",
        };
    }

    const userData = await prisma.public_users.findFirst({
        where: {
            auth_id: user.id,
        },
    });

    // TODO userIdを取得するのめんどくさくない？ authIdをpublic_usersの主キーにした方がいい？

    if (!userData) {
        return {
            success: false,
            code: ActionErrorCode.AUTH_REQUIRED,
            message: "ユーザーが見つかりません",
        };
    }

    if (!name || name.length > MAX_PET_NAME_LENGTH) {
        return {
            success: false,
            code: ActionErrorCode.VALIDATION_ERROR,
            message: `猫の名前は1〜${MAX_PET_NAME_LENGTH}文字で入力してください`,
        };
    }

    if (imagePath && !isValidOwnedImagePath(imagePath, userData.auth_id)) {
        return {
            success: false,
            code: ActionErrorCode.VALIDATION_ERROR,
            message: "画像の指定が不正です",
        };
    }

    try {
        const pet = await prisma.pets.findUnique({
            where: {
                id: petId,
                user_id: userData.id,
            },
        });

        if (!pet) {
            return {
                success: false,
                code: ActionErrorCode.NOT_FOUND,
                message: "飼い猫が見つかりません",
            };
        }

        await prisma.pets.update({
            where: {
                id: petId,
                user_id: userData.id,
            },
            data: {
                name: name,
                neko_id: speciesId,
                sex: sex as SexType,
                birthday: birthday ? new Date(birthday) : undefined,
                age: age,
                ...(imagePath ? { image: imagePath } : {}),
            },
        });

        revalidatePath(`/${userData.alias_id}`);
        return {
            success: true,
            message: "飼い猫を更新しました",
        };

    } catch (error) {
        reportError(error, { scope: "updatePet", petId });
        return {
            success: false,
            code: ActionErrorCode.INTERNAL_SERVER_ERROR,
            message: "飼い猫を更新できませんでした",
        };
    }
}

export async function deletePet(petId: number) {
    const supabase = await createClient();
    const {
        data: { user } } = await supabase.auth.getUser();

    if (!user) {
        throw new Error("ユーザーが見つかりません");
    }

    const userData = await prisma.public_users.findFirst({
        where: {
            auth_id: user.id,
        },
    });

    if (!userData) {
        throw new Error("ユーザーが見つかりません");
    }

    const petData = await prisma.pets.delete({
        where: {
            id: petId,
            user_id: userData.id,
        },
    });

    revalidatePath(`/${userData.alias_id}`);

    return petData;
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

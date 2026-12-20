"use server";

import { Pet, SexType } from "@/types/neko";
import { UserProfile } from "@/types/user";
import { UserPlantCollectionItem, UserStats } from "@/types/post";
import { MAX_PET_NAME_LENGTH, MAX_USER_BIO_LENGTH, STORAGE_PATH } from "@/lib/const";
import { isValidOwnedImagePath } from "@/core/storage-path";
import { Prisma } from "@/generated/prisma/client";
import prisma from "@/lib/prisma";
import { createClient } from "@/lib/supabase/server";
import { pets } from "@/generated/prisma/client";
import { revalidatePath } from "next/cache";
import { ActionErrorCode, ActionResult } from "@/types/common";
import { reportError } from "@/lib/report-error";

/** プロフィールURL /{aliasId} と衝突するため予約する ID (すべて小文字で保持) */
const RESERVED_ALIAS_IDS = new Set([
    "admin", "api", "auth", "contact", "news", "plants", "posts",
    "privacy", "settings", "signin", "signup", "terms", "zukan",
]);

export async function getUserProfile(aliasId: string): Promise<UserProfile | undefined> {
    const userData = await prisma.public_users.findFirst({
        select: {
            id: true,
            alias_id: true,
            auth_id: true,
            name: true,
            image: true,
            bio: true,
        },
        where: {
            alias_id: aliasId,
        },
    });

    if (!userData) {
        return undefined;
    }

    // isSelf はサーバー内で判定し、auth_id 自体は返却しない (内部ID露出防止)
    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();

    return {
        id: userData.id,
        aliasId: userData.alias_id,
        name: userData.name,
        imageSrc: userData.image ? STORAGE_PATH.USER_PROFILE + userData.image : undefined,
        bio: userData.bio ?? undefined,
        isSelf: user != null && user.id === userData.auth_id,
    };
}

export async function getUserProfileByAuthId(): Promise<UserProfile | undefined> {
    const supabase = await createClient();

    const {
        data: { user },
    } = await supabase.auth.getUser();

    if (!user) {
        return undefined;
    }

    const userData = await prisma.public_users.findFirst({
        where: {
            auth_id: user.id,
        },
    });

    // TODO public_usersのテーブルにデータがない場合は登録ページに飛ばしてもいい
    if (!userData) {
        return undefined;
    }
    return {
        id: userData.id,
        aliasId: userData.alias_id,
        name: userData.name,
        imageSrc: userData.image ? STORAGE_PATH.USER_PROFILE + userData.image : undefined,
        bio: userData.bio ?? undefined,
        isSelf: true,
    };
}

/** 自分の飼い猫一覧 (全属性)。本人以外が呼んでも他人のペットは返さない */
export async function getUserPets(userId: number): Promise<Pet[] | undefined> {
    const supabase = await createClient();
    const { data: { user } } = await supabase.auth.getUser();

    if (!user) {
        return undefined;
    }

    // sex/birthday/age を含む全属性は本人のみ取得可 (公開表示は getPublicUserPets を使う)
    const pets = await prisma.pets.findMany({
        where: {
            user_id: userId,
            users: { auth_id: user.id },
        },
        include: {
            neko: true,
        },
        orderBy: {
            id: "asc",
        },
    });

    if (pets.length === 0) {
        return undefined;
    }

    return pets.map((pet) => ({
        id: pet.id,
        name: pet.name,
        imageSrc: pet.image ? STORAGE_PATH.USER_PET + pet.image : undefined,
        neko: pet.neko,
        sex: pet.sex as SexType ?? undefined,
        birthday: pet.birthday ?? undefined,
        age: pet.age ?? undefined,
    }));
}

/**
 * 公開プロフィール用の飼い猫一覧。
 * 表示に必要な項目のみ返す (sex/birthday/age は返さない。
 * Next.jsは未表示フィールドもクライアントへシリアライズするため、ここで絞る)。
 */
export async function getPublicUserPets(userId: number): Promise<Pet[] | undefined> {
    const pets = await prisma.pets.findMany({
        where: {
            user_id: userId,
        },
        include: {
            neko: true,
        },
        orderBy: {
            id: "asc",
        },
    });

    if (pets.length === 0) {
        return undefined;
    }

    return pets.map((pet) => ({
        id: pet.id,
        name: pet.name,
        imageSrc: pet.image ? STORAGE_PATH.USER_PET + pet.image : undefined,
        neko: pet.neko,
    }));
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
    const grouped = await prisma.$queryRaw<{ plant_id: number, post_count: bigint, cat_count: bigint, latest: Date }[]>(Prisma.sql`
        SELECT ppl.plant_id,
               COUNT(DISTINCT ppl.post_id) AS post_count,
               COUNT(DISTINCT ppe.pet_id) AS cat_count,
               MAX(po.created_at) AS latest
        FROM post_plants ppl
        JOIN posts po ON po.id = ppl.post_id
        LEFT JOIN post_pets ppe ON ppe.post_id = ppl.post_id
        WHERE po.user_id = ${userId}
        GROUP BY ppl.plant_id
        ORDER BY latest DESC
    `);

    if (grouped.length === 0) {
        return [];
    }

    const plantIds = grouped.map((group) => Number(group.plant_id));

    // 各植物の最新投稿画像 (このユーザーの投稿のみ) を取得
    const plants = await prisma.plants.findMany({
        where: {
            id: { in: plantIds },
        },
        include: {
            post_plants: {
                where: { posts: { user_id: userId } },
                orderBy: { posts: { created_at: "desc" } },
                take: 1,
                include: {
                    posts: {
                        include: {
                            post_images: {
                                orderBy: { order: "asc" },
                                take: 1,
                            },
                        },
                    },
                },
            },
        },
    });

    const plantsMap = new Map(plants.map((plant) => [plant.id, plant]));

    return grouped.map((group) => {
        const plant = plantsMap.get(Number(group.plant_id));
        const latestImage = plant?.post_plants?.[0]?.posts?.post_images?.[0]?.image_url;

        return {
            plantId: Number(group.plant_id),
            plantName: plant?.name ?? "",
            mainImageUrl: latestImage ? STORAGE_PATH.POST + latestImage : undefined,
            postCount: Number(group.post_count),
            catCount: Number(group.cat_count),
            latestPostAt: group.latest ?? new Date(0),
        };
    });
}

/** プロフィールに表示する集計 (投稿数・猫数・植物数) を取得する */
export async function getUserStats(userId: number): Promise<UserStats> {
    const [postCount, petCount, plantRows] = await Promise.all([
        prisma.posts.count({
            where: { user_id: userId },
        }),
        prisma.pets.count({
            where: { user_id: userId },
        }),
        prisma.post_plants.findMany({
            where: { posts: { user_id: userId } },
            distinct: ["plant_id"],
            select: { plant_id: true },
        }),
    ]);

    return { postCount, petCount, plantCount: plantRows.length };
}

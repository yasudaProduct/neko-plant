"use server";

import prisma, { getPrisma } from "@/lib/prisma";
import { createClient } from "@/lib/supabase/server";
import { createClient as createClientAdmin } from "@supabase/supabase-js";
import { revalidatePath } from "next/cache";
import { getPost as getPostCore } from "@/core/post/get-post";
import { getSiteStats as getSiteStatsCore } from "@/core/post/get-site-stats";
import { listPosts, type ListPostsInput } from "@/core/post/list-posts";
import type { PostData } from "@/core/post/types";
import { getActor } from "@/lib/core-adapter";
import {
    MAX_POST_COMMENT_LENGTH,
    MAX_POST_IMAGES,
    MAX_POST_PETS,
    MAX_POST_PLANTS,
    STORAGE_PATH,
} from "@/lib/const";
import { isValidOwnedImagePath } from "@/lib/storage-path";
import { ActionErrorCode, ActionResult } from "@/types/common";
import { Post, SiteStats } from "@/types/post";
import { reportError } from "@/lib/report-error";

// 読み取りの中身は core（src/core/post/）にある。ここでは、ログインしたユーザーを渡して core を呼び、
// 画像のパスを公開 URL に変えて返すだけにする（doc/03-architecture/core.md）

/** core の投稿（画像は Storage の中のパス）を、画面に渡す形（画像は公開 URL）に変える */
function toPost(post: PostData): Post {
    return {
        id: post.id,
        comment: post.comment,
        createdAt: post.createdAt,
        imageUrls: post.imagePaths.map((path) => STORAGE_PATH.POST + path),
        plants: post.plants,
        pets: post.pets.map((pet) => ({
            id: pet.id,
            name: pet.name,
            imageSrc: pet.imagePath ? STORAGE_PATH.USER_PET + pet.imagePath : undefined,
            neko: pet.neko,
        })),
        user: {
            aliasId: post.user.aliasId,
            name: post.user.name,
            imageSrc: post.user.imagePath ? STORAGE_PATH.USER_PROFILE + post.user.imagePath : undefined,
        },
        likeCount: post.likeCount,
        likedByMe: post.likedByMe,
        isMine: post.isMine,
    };
}

async function findPosts(input: ListPostsInput): Promise<{ posts: Post[], totalCount: number }> {
    const actor = await getActor();
    const { posts, totalCount } = await listPosts(getPrisma(), actor, input);

    return { posts: posts.map(toPost), totalCount };
}

/** フィード (新着順の全投稿) を取得する */
export async function getFeedPosts(page: number = 1, pageSize: number = 12): Promise<{ posts: Post[], totalCount: number }> {
    return findPosts({ page, pageSize });
}

/** 植物に紐づく投稿を取得する (植物ページのギャラリー) */
export async function getPostsByPlant(plantId: number, page: number = 1, pageSize: number = 12): Promise<{ posts: Post[], totalCount: number }> {
    return findPosts({ plantId, page, pageSize });
}

/** ユーザーの投稿を取得する (プロフィールの投稿グリッド) */
export async function getPostsByUser(userId: number, page: number = 1, pageSize: number = 12): Promise<{ posts: Post[], totalCount: number }> {
    return findPosts({ userId, page, pageSize });
}

/** 投稿を検索する (植物名・コメント・猫種で絞り込み) */
export async function searchPosts(
    query: string,
    nekoSpeciesId?: number,
    page: number = 1,
    pageSize: number = 12
): Promise<{ posts: Post[], totalCount: number }> {
    return findPosts({ query, nekoSpeciesId, page, pageSize });
}

/** 投稿を1件取得する */
export async function getPost(postId: number): Promise<Post | undefined> {
    const actor = await getActor();
    const post = await getPostCore(getPrisma(), actor, { postId });

    return post ? toPost(post) : undefined;
}

/** サイト全体の集計 (投稿数・観測された猫数・収録植物数) */
export async function getSiteStats(): Promise<SiteStats> {
    return getSiteStatsCore(getPrisma());
}

export type CreatePostImageInput = {
    /** クライアントが posts バケットへ直接アップロード済みの画像パス */
    path: string;
    /** この写真に写っている植物 (0件可。投稿全体では1つ以上必要) */
    plantIds: number[];
};

export type CreatePostInput = {
    /** 表示順の画像。plantIds は写真ごとの植物タグ */
    images: CreatePostImageInput[];
    petIds: number[];
    comment?: string;
};

/** 投稿を作成する (写真1〜3枚 + 写真ごとの植物タグ + 猫タグ + コメント(任意)) */
export async function createPost(input: CreatePostInput): Promise<ActionResult<{ postId: number }>> {
    try {
        const supabase = await createClient();

        const { data: { user } } = await supabase.auth.getUser();

        if (!user) {
            return { success: false, code: ActionErrorCode.AUTH_REQUIRED, message: "ログインが必要です。" };
        }

        const userData = await prisma.public_users.findUnique({
            where: { auth_id: user.id },
        });

        if (!userData) {
            return { success: false, code: ActionErrorCode.AUTH_REQUIRED, message: "ユーザーが見つかりません。" };
        }

        // バリデーション
        if (!input.images || input.images.length === 0) {
            return { success: false, code: ActionErrorCode.VALIDATION_ERROR, message: "写真を1枚以上選択してください。" };
        }
        if (input.images.length > MAX_POST_IMAGES) {
            return { success: false, code: ActionErrorCode.VALIDATION_ERROR, message: `写真は最大${MAX_POST_IMAGES}枚までです。` };
        }
        const imagePaths = input.images.map((image) => image.path);
        if (new Set(imagePaths).size !== imagePaths.length) {
            return { success: false, code: ActionErrorCode.VALIDATION_ERROR, message: "画像の指定が不正です。" };
        }
        for (const imagePath of imagePaths) {
            if (!isValidOwnedImagePath(imagePath, userData.auth_id)) {
                return { success: false, code: ActionErrorCode.VALIDATION_ERROR, message: "画像の指定が不正です。" };
            }
        }
        for (const image of input.images) {
            if (!Array.isArray(image.plantIds)) {
                return { success: false, code: ActionErrorCode.VALIDATION_ERROR, message: "画像の指定が不正です。" };
            }
            if (image.plantIds.length > MAX_POST_PLANTS) {
                return { success: false, code: ActionErrorCode.VALIDATION_ERROR, message: `植物は最大${MAX_POST_PLANTS}つまでです。` };
            }
        }
        // 写真ごとのタグは写真内で重複排除し、投稿全体の植物は和集合で扱う
        // (同じ植物が複数の写真に写っていても、投稿としては1つとして数える)
        const imagePlantIds = input.images.map((image) => [...new Set(image.plantIds)]);
        const unionPlantIds = [...new Set(imagePlantIds.flat())];
        if (unionPlantIds.length === 0) {
            return { success: false, code: ActionErrorCode.VALIDATION_ERROR, message: "植物を1つ以上選択してください。" };
        }
        if (unionPlantIds.length > MAX_POST_PLANTS) {
            return { success: false, code: ActionErrorCode.VALIDATION_ERROR, message: `植物は最大${MAX_POST_PLANTS}つまでです。` };
        }
        if (!input.petIds || input.petIds.length === 0) {
            return { success: false, code: ActionErrorCode.VALIDATION_ERROR, message: "写っている猫を選択してください。" };
        }
        if (input.petIds.length > MAX_POST_PETS) {
            return { success: false, code: ActionErrorCode.VALIDATION_ERROR, message: `猫は最大${MAX_POST_PETS}匹までタグ付けできます。` };
        }
        if (input.comment && input.comment.length > MAX_POST_COMMENT_LENGTH) {
            return { success: false, code: ActionErrorCode.VALIDATION_ERROR, message: `コメントは${MAX_POST_COMMENT_LENGTH}文字以内で入力してください。` };
        }

        const plantIds = unionPlantIds;
        const petIds = [...new Set(input.petIds)];

        const [plantCount, myPetCount] = await Promise.all([
            prisma.plants.count({
                where: { id: { in: plantIds } },
            }),
            prisma.pets.count({
                where: {
                    id: { in: petIds },
                    user_id: userData.id,
                },
            }),
        ]);

        if (plantCount !== plantIds.length) {
            return { success: false, code: ActionErrorCode.NOT_FOUND, message: "植物が見つかりません。" };
        }

        // 猫タグは自分の飼い猫のみ許可
        if (myPetCount !== petIds.length) {
            return { success: false, code: ActionErrorCode.NOT_FOUND, message: "飼い猫が見つかりません。" };
        }

        let newPostId = 0;
        await prisma.$transaction(async (tx) => {
            const post = await tx.posts.create({
                data: {
                    user_id: userData.id,
                    comment: input.comment?.trim() || null,
                },
            });

            await tx.post_plants.createMany({
                data: plantIds.map((plantId) => ({
                    post_id: post.id,
                    plant_id: plantId,
                })),
            });

            await tx.post_pets.createMany({
                data: petIds.map((petId) => ({
                    post_id: post.id,
                    pet_id: petId,
                })),
            });

            // 画像はクライアントが {auth_id}/{uuid}/... へ直接アップロード済み。
            // パスの実在確認はしない (偽パスで壊れるのは本人の投稿の表示のみで、
            // 他人のパスはプレフィックス検証で拒否済み。list のコストに見合わない)。
            // createMany はIDを返さないため、写真ごとの植物タグの紐付けに備えて
            // 1枚ずつ create する (最大 MAX_POST_IMAGES 枚)
            const postImagePlantRows: { post_image_id: number; plant_id: number }[] = [];
            for (const [i, image] of input.images.entries()) {
                const createdImage = await tx.post_images.create({
                    data: {
                        post_id: post.id,
                        image_url: image.path,
                        order: i,
                    },
                });
                for (const plantId of imagePlantIds[i]) {
                    postImagePlantRows.push({ post_image_id: createdImage.id, plant_id: plantId });
                }
            }
            if (postImagePlantRows.length > 0) {
                await tx.post_image_plants.createMany({ data: postImagePlantRows });
            }

            newPostId = post.id;
        });

        revalidatePath("/");
        for (const plantId of plantIds) {
            revalidatePath(`/plants/${plantId}`);
        }
        revalidatePath(`/${userData.alias_id}`);

        return { success: true, message: "投稿しました。", data: { postId: newPostId } };
    } catch (error) {
        reportError(error, { scope: "createPost", imageCount: input.images?.length ?? 0 });
        return { success: false, code: ActionErrorCode.INTERNAL_SERVER_ERROR, message: "投稿に失敗しました。" };
    }
}

/** 投稿を削除する (本人または管理者のみ) */
export async function deletePost(postId: number): Promise<ActionResult> {
    try {
        const supabase = await createClient();

        const { data: { user } } = await supabase.auth.getUser();

        if (!user) {
            return { success: false, code: ActionErrorCode.AUTH_REQUIRED, message: "ログインが必要です。" };
        }

        const userData = await prisma.public_users.findUnique({
            where: { auth_id: user.id },
        });

        if (!userData) {
            return { success: false, code: ActionErrorCode.AUTH_REQUIRED, message: "ユーザーが見つかりません。" };
        }

        const post = await prisma.posts.findUnique({
            where: { id: postId },
            include: {
                post_images: true,
                post_plants: { select: { plant_id: true } },
                users: { select: { alias_id: true } },
            },
        });

        if (!post) {
            return { success: false, code: ActionErrorCode.NOT_FOUND, message: "投稿が見つかりません。" };
        }

        if (post.user_id !== userData.id && userData.role !== "admin") {
            return { success: false, code: ActionErrorCode.NOT_FOUND, message: "投稿が見つかりません。" };
        }

        await prisma.posts.delete({
            where: { id: postId },
        });

        // ストレージの画像を削除する。管理者が他人の投稿を消す場合、投稿者本人の
        // クライアントではストレージRLSに弾かれ画像が公開URLで残るため、
        // service_role で削除して確実に消す (モデレーションの実効性を担保)。
        if (post.post_images.length > 0) {
            const supabaseAdmin = createClientAdmin(
                process.env.NEXT_PUBLIC_SUPABASE_URL!,
                process.env.SUPABASE_SERVICE_ROLE_KEY!,
            );
            const { error } = await supabaseAdmin.storage
                .from("posts")
                .remove(post.post_images.map((image) => image.image_url));

            if (error) {
                reportError(error, { scope: "deletePost.storage", postId, imageCount: post.post_images.length });
            }
        }

        revalidatePath("/");
        for (const postPlant of post.post_plants) {
            revalidatePath(`/plants/${postPlant.plant_id}`);
        }
        revalidatePath(`/${post.users.alias_id}`);

        return { success: true, message: "投稿を削除しました。" };
    } catch (error) {
        reportError(error, { scope: "deletePost", postId });
        return { success: false, code: ActionErrorCode.INTERNAL_SERVER_ERROR, message: "投稿の削除に失敗しました。" };
    }
}

/** いいねをトグルする */
export async function togglePostLike(postId: number): Promise<ActionResult<{ liked: boolean, likeCount: number }>> {
    try {
        const supabase = await createClient();

        const { data: { user } } = await supabase.auth.getUser();

        if (!user) {
            return { success: false, code: ActionErrorCode.AUTH_REQUIRED, message: "いいねするにはログインしてください。" };
        }

        const userData = await prisma.public_users.findUnique({
            where: { auth_id: user.id },
        });

        if (!userData) {
            return { success: false, code: ActionErrorCode.AUTH_REQUIRED, message: "ユーザーが見つかりません。" };
        }

        const post = await prisma.posts.findUnique({
            where: { id: postId },
        });

        if (!post) {
            return { success: false, code: ActionErrorCode.NOT_FOUND, message: "投稿が見つかりません。" };
        }

        const existing = await prisma.post_likes.findUnique({
            where: {
                post_id_user_id: {
                    post_id: postId,
                    user_id: userData.id,
                },
            },
        });

        let liked: boolean;
        if (existing) {
            await prisma.post_likes.delete({
                where: { id: existing.id },
            });
            liked = false;
        } else {
            await prisma.post_likes.create({
                data: {
                    post_id: postId,
                    user_id: userData.id,
                },
            });
            liked = true;
        }

        const likeCount = await prisma.post_likes.count({
            where: { post_id: postId },
        });

        return { success: true, data: { liked, likeCount } };
    } catch (error) {
        reportError(error, { scope: "togglePostLike", postId });
        return { success: false, code: ActionErrorCode.INTERNAL_SERVER_ERROR, message: "いいねに失敗しました。" };
    }
}

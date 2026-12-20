"use server";

import { getPrisma } from "@/lib/prisma";
import { createClient as createClientAdmin } from "@supabase/supabase-js";
import { revalidatePath } from "next/cache";
import { createPost as createPostCore, type CreatePostInput } from "@/core/post/create-post";
import { deletePost as deletePostCore } from "@/core/post/delete-post";
import { getPost as getPostCore } from "@/core/post/get-post";
import { getSiteStats as getSiteStatsCore } from "@/core/post/get-site-stats";
import { listPosts, type ListPostsInput } from "@/core/post/list-posts";
import { togglePostLike as togglePostLikeCore } from "@/core/post/toggle-post-like";
import type { PostData } from "@/core/post/types";
import { getActor, toActionResult } from "@/lib/core-adapter";
import { STORAGE_PATH } from "@/lib/const";
import { ActionErrorCode, ActionResult } from "@/types/common";
import { Post, SiteStats } from "@/types/post";
import { reportError } from "@/lib/report-error";

// 中身は core（src/core/post/）にある。ここでは、ログインしたユーザーを渡して core を呼ぶ。
// 読み取りは画像のパスを公開 URL に変えて返し、書き込みはページの再検証・Storage の画像の削除・エラーの通知をする
// （doc/03-architecture/core.md）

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

/** 投稿を作成する (写真1〜3枚 + 写真ごとの植物タグ + 猫タグ + コメント(任意)) */
export async function createPost(input: CreatePostInput): Promise<ActionResult<{ postId: number }>> {
    try {
        const actor = await getActor();
        if (!actor) {
            return { success: false, code: ActionErrorCode.AUTH_REQUIRED, message: "ログインが必要です。" };
        }

        const result = await createPostCore(getPrisma(), actor, input);
        if (!result.ok) {
            return toActionResult(result.error);
        }

        const { postId, plantIds, aliasId } = result.value;
        revalidatePath("/");
        for (const plantId of plantIds) {
            revalidatePath(`/plants/${plantId}`);
        }
        revalidatePath(`/${aliasId}`);

        return { success: true, message: "投稿しました。", data: { postId } };
    } catch (error) {
        reportError(error, { scope: "createPost", imageCount: input.images?.length ?? 0 });
        return { success: false, code: ActionErrorCode.INTERNAL_SERVER_ERROR, message: "投稿に失敗しました。" };
    }
}

/** 投稿を削除する (本人または管理者のみ) */
export async function deletePost(postId: number): Promise<ActionResult> {
    try {
        const actor = await getActor();
        if (!actor) {
            return { success: false, code: ActionErrorCode.AUTH_REQUIRED, message: "ログインが必要です。" };
        }

        const result = await deletePostCore(getPrisma(), actor, { postId });
        if (!result.ok) {
            return toActionResult(result.error);
        }

        const { imagePaths, plantIds, aliasId } = result.value;

        // ストレージの画像を削除する。管理者が他人の投稿を消す場合、投稿者本人の
        // クライアントではストレージRLSに弾かれ画像が公開URLで残るため、
        // service_role で削除して確実に消す (モデレーションの実効性を担保)。
        if (imagePaths.length > 0) {
            const supabaseAdmin = createClientAdmin(
                process.env.NEXT_PUBLIC_SUPABASE_URL!,
                process.env.SUPABASE_SERVICE_ROLE_KEY!,
            );
            const { error } = await supabaseAdmin.storage
                .from("posts")
                .remove(imagePaths);

            if (error) {
                reportError(error, { scope: "deletePost.storage", postId, imageCount: imagePaths.length });
            }
        }

        revalidatePath("/");
        for (const plantId of plantIds) {
            revalidatePath(`/plants/${plantId}`);
        }
        revalidatePath(`/${aliasId}`);

        return { success: true, message: "投稿を削除しました。" };
    } catch (error) {
        reportError(error, { scope: "deletePost", postId });
        return { success: false, code: ActionErrorCode.INTERNAL_SERVER_ERROR, message: "投稿の削除に失敗しました。" };
    }
}

/** いいねをトグルする */
export async function togglePostLike(postId: number): Promise<ActionResult<{ liked: boolean, likeCount: number }>> {
    try {
        const actor = await getActor();
        if (!actor) {
            return { success: false, code: ActionErrorCode.AUTH_REQUIRED, message: "いいねするにはログインしてください。" };
        }

        const result = await togglePostLikeCore(getPrisma(), actor, { postId });
        if (!result.ok) {
            return toActionResult(result.error);
        }

        return { success: true, data: result.value };
    } catch (error) {
        reportError(error, { scope: "togglePostLike", postId });
        return { success: false, code: ActionErrorCode.INTERNAL_SERVER_ERROR, message: "いいねに失敗しました。" };
    }
}

import { z } from "zod";
import type { Actor } from "../actor";
import type { Db } from "../db";
import { isId } from "../id";
import { ErrorCode, fail, ok, type CoreResult } from "../result";
import { isValidOwnedImagePath } from "../storage-path";
import { findMe } from "../user/find-me";
import { parseInput } from "../validation";
import { MAX_POST_COMMENT_LENGTH, MAX_POST_IMAGES, MAX_POST_PETS, MAX_POST_PLANTS } from "./limits";

const INVALID_IMAGES = "画像の指定が不正です。";
const NO_IMAGES = "写真を1枚以上選択してください。";
const TOO_MANY_PLANTS = `植物は最大${MAX_POST_PLANTS}つまでです。`;
const NO_PETS = "写っている猫を選択してください。";
const PLANT_NOT_FOUND = "植物が見つかりません。";
const PET_NOT_FOUND = "飼い猫が見つかりません。";

// 植物と猫の ID は、ここでは数であることだけを確かめる。
// ID として正しくない値（小数など）は、植物や猫が見つからないのと同じに扱う（createPost() の中で確かめる）
const imageInput = z.object(
    {
        /** クライアントが posts バケットへ直接アップロードした画像のパス。自分のフォルダの下か、は関数の中で確かめる */
        path: z.string(INVALID_IMAGES),
        /** この写真に写っている植物（0件でもよい。投稿全体では1つ以上要る） */
        plantIds: z.array(z.number(INVALID_IMAGES), INVALID_IMAGES).max(MAX_POST_PLANTS, TOO_MANY_PLANTS),
    },
    INVALID_IMAGES,
);

export const createPostInput = z.object({
    /** 表示順の写真 */
    images: z.array(imageInput, NO_IMAGES).min(1, NO_IMAGES).max(MAX_POST_IMAGES, `写真は最大${MAX_POST_IMAGES}枚までです。`),
    petIds: z.array(z.number(), NO_PETS).min(1, NO_PETS).max(MAX_POST_PETS, `猫は最大${MAX_POST_PETS}匹までタグ付けできます。`),
    comment: z
        .string()
        .max(MAX_POST_COMMENT_LENGTH, `コメントは${MAX_POST_COMMENT_LENGTH}文字以内で入力してください。`)
        .nullish(),
});

export type CreatePostInput = z.input<typeof createPostInput>;

export type CreatedPost = {
    postId: number;
    /** 投稿に付けた植物（写真ごとの植物の和集合）。web は植物のページを再検証する */
    plantIds: number[];
    /** 投稿したユーザーの alias_id。web はプロフィールのページを再検証する */
    aliasId: string;
};

/**
 * 投稿を作る（写真1〜3枚、写真ごとの植物、猫、コメント（任意））。
 * 画像はクライアントが Storage に直接アップロードしてあり、ここではパスだけを受け取る
 */
export async function createPost(db: Db, actor: Actor, input: CreatePostInput): Promise<CoreResult<CreatedPost>> {
    const me = await findMe(db, actor);
    if (!me) {
        return fail(ErrorCode.AUTH_REQUIRED, "ユーザーが見つかりません。");
    }

    const parsed = parseInput(createPostInput, input);
    if (!parsed.ok) {
        return parsed;
    }
    const { images, comment } = parsed.value;

    // 他人のファイルを自分の投稿に使わせない（Storage の RLS と同じ「パスの1階層目 = 自分の auth_id」のルール）
    const imagePaths = images.map((image) => image.path);
    if (
        new Set(imagePaths).size !== imagePaths.length ||
        !imagePaths.every((path) => isValidOwnedImagePath(path, me.authId))
    ) {
        return fail(ErrorCode.VALIDATION_ERROR, INVALID_IMAGES);
    }

    // 写真ごとの植物は写真の中で重複を除き、投稿全体の植物は和集合にする
    // (同じ植物が複数の写真に写っていても、投稿としては1つとして数える)
    const imagePlantIds = images.map((image) => [...new Set(image.plantIds)]);
    const plantIds = [...new Set(imagePlantIds.flat())];
    if (plantIds.length === 0) {
        return fail(ErrorCode.VALIDATION_ERROR, "植物を1つ以上選択してください。");
    }
    if (plantIds.length > MAX_POST_PLANTS) {
        return fail(ErrorCode.VALIDATION_ERROR, TOO_MANY_PLANTS);
    }
    const petIds = [...new Set(parsed.value.petIds)];

    // ID として正しくない値（小数など）は、DB に問い合わせずに、見つからないのと同じに扱う
    if (!plantIds.every(isId)) {
        return fail(ErrorCode.NOT_FOUND, PLANT_NOT_FOUND);
    }
    if (!petIds.every(isId)) {
        return fail(ErrorCode.NOT_FOUND, PET_NOT_FOUND);
    }

    const [plantCount, myPetCount] = await Promise.all([
        db.plants.count({
            where: { id: { in: plantIds } },
        }),
        db.pets.count({
            where: {
                id: { in: petIds },
                user_id: me.id,
            },
        }),
    ]);

    if (plantCount !== plantIds.length) {
        return fail(ErrorCode.NOT_FOUND, PLANT_NOT_FOUND);
    }

    // 猫は自分の飼い猫だけを付けられる
    if (myPetCount !== petIds.length) {
        return fail(ErrorCode.NOT_FOUND, PET_NOT_FOUND);
    }

    const postId = await db.$transaction(async (tx) => {
        const post = await tx.posts.create({
            data: {
                user_id: me.id,
                comment: comment?.trim() || null,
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
        for (const [i, image] of images.entries()) {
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

        return post.id;
    });

    return ok({ postId, plantIds, aliasId: me.aliasId });
}

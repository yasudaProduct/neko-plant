import type { Actor } from "../actor";
import type { Db } from "../db";

/** 退会のときに Storage から消す画像。どれもバケットの中のパス */
export type AccountImages = {
    /** 投稿の写真（posts バケット） */
    postImagePaths: string[];
    /** 猫の写真（user_pets バケット） */
    petImagePaths: string[];
    /** プロフィール画像（user_profiles バケット）。無ければ null */
    profileImagePath: string | null;
};

/**
 * 退会するユーザーの画像のパスを集める。
 * 退会では Auth のユーザーを消し、public.users・投稿・猫などの行はカスケードで消える。
 * 行が消えるとパスが分からなくなるので、消す前に呼ぶ。Auth のユーザーと Storage の画像は呼び出し側が消す
 * （core は外部サービスを呼ばない）。
 * public.users の行が無いユーザー（ふつうは起きない）は、画像なしとして空を返す。そのまま退会はできる
 */
export async function collectAccountImages(db: Db, actor: Actor): Promise<AccountImages> {
    const user = await db.public_users.findUnique({
        where: { auth_id: actor.authId },
        select: { id: true, image: true },
    });

    if (!user) {
        return { postImagePaths: [], petImagePaths: [], profileImagePath: null };
    }

    const [postImages, pets] = await Promise.all([
        db.post_images.findMany({
            where: { posts: { user_id: user.id } },
            select: { image_url: true },
        }),
        db.pets.findMany({
            where: { user_id: user.id, image: { not: null } },
            select: { image: true },
        }),
    ]);

    return {
        postImagePaths: postImages.map((image) => image.image_url),
        // 空の文字列は写真なしとして扱う（読み取りと同じ）
        petImagePaths: pets.flatMap((pet) => (pet.image ? [pet.image] : [])),
        profileImagePath: user.image || null,
    };
}

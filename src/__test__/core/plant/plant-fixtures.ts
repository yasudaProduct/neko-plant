// 植物の core のテストで使う、ログインしたユーザーと DB の行
import { Prisma } from "@/generated/prisma/client";

export const actor = { authId: "auth-1" };

/** ログインしたユーザーの public.users の行（一般のユーザー） */
export const me = { id: 1, auth_id: "auth-1", alias_id: "neko_lover", role: "user" };

/** 管理者の public.users の行 */
export const admin = { ...me, role: "admin" };

/** DB から読んだ植物の行（plantSelect で読む形）。imagePath を渡すと、いちばん新しい投稿の1枚目の写真にする */
export function plantRow(id: number, name: string, imagePath?: string, overrides: Record<string, unknown> = {}) {
    return {
        id,
        name,
        scientific_name: null,
        family: null,
        genus: null,
        species: null,
        post_plants: imagePath ? [{ posts: { post_images: [{ image_url: imagePath }] } }] : [],
        ...overrides,
    };
}

/** 共存実績の集計（countCoexistence の生の SQL）が返す行 */
export function coexistenceRow(plantId: number, postCount: number, catCount: number) {
    return { plant_id: plantId, post_count: BigInt(postCount), cat_count: BigInt(catCount) };
}

/** db.$queryRaw に渡った SQL（Prisma.sql で組み立てたもの） */
export type RawQuery = { sql: string; values: unknown[] };

/** SQL の空白を詰める（改行や字下げに左右されずに中身を比べるため） */
export function squish(sql: string): string {
    return sql.replace(/\s+/g, " ").trim();
}

/** 植物名の一意インデックス違反（DB の 23505 を Prisma が P2002 にしたもの） */
export function uniqueViolation() {
    return new Prisma.PrismaClientKnownRequestError("Unique constraint failed", {
        code: "P2002",
        clientVersion: "test",
    });
}

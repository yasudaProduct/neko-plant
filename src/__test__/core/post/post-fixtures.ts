// 投稿の core のテスト（list-posts・get-post）で使う、DB の行とモックの db
import { vi } from "vitest";
import type { Db } from "@/core/db";

export const actor = { authId: "auth-1" };

/** ログインしたユーザーの public.users の行 */
export const me = { id: 1, auth_id: "auth-1", alias_id: "neko_lover", role: "user" };

/** DB から読んだ投稿の行（postSelect で読む形） */
export function postRow(overrides: Record<string, unknown> = {}) {
    return {
        id: 10,
        comment: "テスト投稿",
        created_at: new Date("2026-07-01T00:00:00Z"),
        users: { id: 1, alias_id: "neko_lover", name: "テストユーザー", image: "auth-1/profile.png" },
        post_plants: [{ plants: { id: 5, name: "パキラ" } }],
        post_pets: [
            { pets: { id: 3, name: "ミケ", image: "auth-1/mike.png", neko: { id: 1, name: "雑種" } } },
        ],
        post_images: [{ image_url: "auth-1/10/1_a.jpg" }, { image_url: "auth-1/10/2_b.jpg" }],
        post_likes: [{ id: 100 }],
        _count: { post_likes: 2 },
        ...overrides,
    };
}

/** postRow() を core の形にしたもの（植物 5 の猫は4匹） */
export const postData = {
    id: 10,
    comment: "テスト投稿",
    createdAt: new Date("2026-07-01T00:00:00Z"),
    imagePaths: ["auth-1/10/1_a.jpg", "auth-1/10/2_b.jpg"],
    plants: [{ id: 5, name: "パキラ", catCount: 4 }],
    pets: [{ id: 3, name: "ミケ", imagePath: "auth-1/mike.png", neko: { id: 1, name: "雑種" } }],
    user: { aliasId: "neko_lover", name: "テストユーザー", imagePath: "auth-1/profile.png" },
    likeCount: 2,
    likedByMe: true,
    isMine: true,
};

type MockOptions = {
    /** public.users の行。省略すると me */
    user?: unknown;
    /** posts.findMany の結果。省略すると [postRow()] */
    rows?: unknown[];
    /** posts.findUnique の結果。省略すると postRow() */
    row?: unknown;
    /** posts.count の結果。省略すると rows の件数 */
    totalCount?: number;
    /** 共存実績の集計の結果。省略すると植物 5 が投稿6件・猫4匹 */
    coexistence?: unknown[];
};

// core は db を引数で受け取るので、vi.mock でモジュールを差し替えずに、モックの db をそのまま渡す
export function mockDb(options: MockOptions = {}) {
    const rows = options.rows ?? [postRow()];
    const mocks = {
        public_users: {
            findUnique: vi.fn().mockResolvedValue("user" in options ? options.user : me),
        },
        posts: {
            count: vi.fn().mockResolvedValue(options.totalCount ?? rows.length),
            findMany: vi.fn().mockResolvedValue(rows),
            findUnique: vi.fn().mockResolvedValue("row" in options ? options.row : postRow()),
        },
        $queryRaw: vi.fn().mockResolvedValue(
            options.coexistence ?? [{ plant_id: 5, post_count: BigInt(6), cat_count: BigInt(4) }],
        ),
    };
    return { db: mocks as unknown as Db, mocks };
}

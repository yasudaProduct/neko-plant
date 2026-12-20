// 管理画面の core のテストで使う、ログインしたユーザーとモックの db
import { expect, vi } from "vitest";
import type { Db } from "@/core/db";
import { ErrorCode } from "@/core/result";

export const actor = { authId: "auth-admin" };

/** ログインしたユーザーの public.users の行（管理者） */
export const adminRow = { id: 1, auth_id: "auth-admin", alias_id: "testadmin", role: "admin" };

/** 管理者でないユーザーの行（moderator も管理画面には入れない） */
export const userRow = { ...adminRow, role: "user" };
export const moderatorRow = { ...adminRow, role: "moderator" };
/** role が空の行（一般ユーザーとして扱う） */
export const nullRoleRow = { ...adminRow, role: null };

export const forbidden = { ok: false, error: { code: ErrorCode.FORBIDDEN, message: "管理者権限が必要です。" } };
export const authRequired = { ok: false, error: { code: ErrorCode.AUTH_REQUIRED, message: "ユーザーが見つかりません。" } };

/**
 * 管理画面の core が使う db。既定は、ログインしたユーザーが管理者で、読み取りは空、書き込みは1件に当たる
 */
export function mockAdminDb(options: {
    me?: unknown;
    counts?: { users?: number; plants?: number; posts?: number; likes?: number };
    posts?: unknown[];
    users?: unknown[];
    updatedCount?: number;
} = {}) {
    const counts = options.counts ?? {};
    const mocks = {
        public_users: {
            findUnique: vi.fn().mockResolvedValue("me" in options ? options.me : adminRow),
            count: vi.fn().mockResolvedValue(counts.users ?? 0),
            findMany: vi.fn().mockResolvedValue(options.users ?? []),
            updateMany: vi.fn().mockResolvedValue({ count: options.updatedCount ?? 1 }),
        },
        plants: { count: vi.fn().mockResolvedValue(counts.plants ?? 0) },
        posts: {
            count: vi.fn().mockResolvedValue(counts.posts ?? 0),
            findMany: vi.fn().mockResolvedValue(options.posts ?? []),
        },
        post_likes: { count: vi.fn().mockResolvedValue(counts.likes ?? 0) },
    };
    return { db: mocks as unknown as Db, mocks };
}

/** 管理者でないときに、DB の中身を読んでも書いてもいないこと（ログインしたユーザーの行を引く以外） */
export function expectNoDataAccess(mocks: ReturnType<typeof mockAdminDb>["mocks"]) {
    for (const fn of [
        mocks.public_users.count,
        mocks.public_users.findMany,
        mocks.public_users.updateMany,
        mocks.plants.count,
        mocks.posts.count,
        mocks.posts.findMany,
        mocks.post_likes.count,
    ]) {
        expect(fn).not.toHaveBeenCalled();
    }
}

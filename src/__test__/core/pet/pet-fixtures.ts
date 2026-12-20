// 猫の書き込み（追加・編集・削除）の core のテストで使う、ログインしたユーザーとモックの db
import { vi } from "vitest";
import type { Db } from "@/core/db";

export const actor = { authId: "auth-7" };

/** ログインしたユーザーの public.users の行 */
export const me = { id: 7, auth_id: "auth-7", alias_id: "taro", role: "user" };

/**
 * 猫の書き込みが使う db。既定は、行があり、猫種があり、自分の猫（ID 3）があり、書き込みが1件に当たる
 */
export function mockPetDb(options: {
    user?: unknown;
    neko?: unknown;
    pet?: unknown;
    updatedCount?: number;
    deletedCount?: number;
} = {}) {
    const mocks = {
        public_users: {
            findUnique: vi.fn().mockResolvedValue("user" in options ? options.user : me),
        },
        neko: {
            findUnique: vi.fn().mockResolvedValue("neko" in options ? options.neko : { id: 1 }),
        },
        pets: {
            findFirst: vi.fn().mockResolvedValue("pet" in options ? options.pet : { id: 3 }),
            create: vi.fn<(args: { data: Record<string, unknown>; select: unknown }) => Promise<unknown>>()
                .mockResolvedValue({ id: 3 }),
            updateMany: vi.fn<(args: { where: unknown; data: Record<string, unknown> }) => Promise<unknown>>()
                .mockResolvedValue({ count: options.updatedCount ?? 1 }),
            deleteMany: vi.fn().mockResolvedValue({ count: options.deletedCount ?? 1 }),
        },
    };
    return { db: mocks as unknown as Db, mocks };
}

/** 誕生日を、保存する形（その日の 0 時（UTC）の Date）にする */
export function utcDate(year: number, month: number, day: number) {
    return new Date(Date.UTC(year, month - 1, day));
}

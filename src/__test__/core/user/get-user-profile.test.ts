import { describe, expect, it, vi } from "vitest";
import type { Db } from "@/core/db";
import { getUserProfile } from "@/core/user/get-user-profile";

/** public.users の行（プロフィールの select で読む項目） */
const userRow = {
    id: 7,
    auth_id: "auth-7",
    alias_id: "testuser",
    name: "テストユーザー",
    image: "auth-7/profile_1.jpg",
    bio: "猫と植物が好きです",
};

function mockDb(user: unknown) {
    const findFirst = vi.fn().mockResolvedValue(user);
    const db = { public_users: { findFirst } } as unknown as Db;
    return { db, findFirst };
}

describe("getUserProfile", () => {
    it("alias_id が一致するユーザーを引き、auth_id を含めずに返す", async () => {
        const { db, findFirst } = mockDb(userRow);

        const result = await getUserProfile(db, null, { aliasId: "testuser" });

        expect(result).toEqual({
            id: 7,
            aliasId: "testuser",
            name: "テストユーザー",
            imagePath: "auth-7/profile_1.jpg",
            bio: "猫と植物が好きです",
            isSelf: false,
        });
        // auth_id（Supabase Auth のユーザー ID）はブラウザに渡さない
        expect(Object.values(result!)).not.toContain("auth-7");
        expect(result).not.toHaveProperty("authId");
        expect(findFirst).toHaveBeenCalledWith({
            // 大文字小文字を区別して完全に一致するものを引く（今の URL の扱いのまま）
            where: { alias_id: "testuser" },
            select: { id: true, auth_id: true, alias_id: true, name: true, image: true, bio: true },
        });
    });

    it("本人が見ていれば isSelf を true にする", async () => {
        const { db } = mockDb(userRow);

        const result = await getUserProfile(db, { authId: "auth-7" }, { aliasId: "testuser" });

        expect(result?.isSelf).toBe(true);
    });

    it("ほかのユーザーが見ていれば isSelf は false", async () => {
        const { db } = mockDb(userRow);

        const result = await getUserProfile(db, { authId: "auth-8" }, { aliasId: "testuser" });

        expect(result?.isSelf).toBe(false);
    });

    it("画像と自己紹介が無ければ undefined にする（画像の空文字も画像なしにする）", async () => {
        const { db } = mockDb({ ...userRow, image: "", bio: null });

        const result = await getUserProfile(db, null, { aliasId: "testuser" });

        expect(result?.imagePath).toBeUndefined();
        expect(result?.bio).toBeUndefined();
    });

    it("見つからなければ null を返す", async () => {
        const { db } = mockDb(null);

        await expect(getUserProfile(db, null, { aliasId: "unknown" })).resolves.toBeNull();
    });

    it.each([undefined, null, 123])("alias_id が文字列でない (%s) なら、DB に問い合わせずに null を返す", async (aliasId) => {
        const { db, findFirst } = mockDb(userRow);

        await expect(getUserProfile(db, null, { aliasId: aliasId as unknown as string })).resolves.toBeNull();
        expect(findFirst).not.toHaveBeenCalled();
    });
});

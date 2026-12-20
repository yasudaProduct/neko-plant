import { describe, expect, it, vi } from "vitest";
import type { Db } from "@/core/db";
import { getMyProfile } from "@/core/user/get-my-profile";

function mockDb(user: unknown) {
    const findUnique = vi.fn().mockResolvedValue(user);
    const db = { public_users: { findUnique } } as unknown as Db;
    return { db, findUnique };
}

describe("getMyProfile", () => {
    it("auth_id で自分の行を引き、isSelf を true にして返す（auth_id は返さない）", async () => {
        const { db, findUnique } = mockDb({
            id: 7,
            auth_id: "auth-7",
            alias_id: "testuser",
            name: "テストユーザー",
            image: "auth-7/profile_1.jpg",
            bio: null,
        });

        const result = await getMyProfile(db, { authId: "auth-7" });

        expect(result).toEqual({
            id: 7,
            aliasId: "testuser",
            name: "テストユーザー",
            imagePath: "auth-7/profile_1.jpg",
            bio: undefined,
            isSelf: true,
        });
        expect(result).not.toHaveProperty("authId");
        expect(findUnique).toHaveBeenCalledWith({
            where: { auth_id: "auth-7" },
            select: { id: true, auth_id: true, alias_id: true, name: true, image: true, bio: true },
        });
    });

    it("public.users の行が無ければ null を返す", async () => {
        const { db } = mockDb(null);

        await expect(getMyProfile(db, { authId: "auth-7" })).resolves.toBeNull();
    });
});

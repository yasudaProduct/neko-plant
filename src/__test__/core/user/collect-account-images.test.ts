import { describe, expect, it, vi } from "vitest";
import type { Db } from "@/core/db";
import { collectAccountImages } from "@/core/user/collect-account-images";

const actor = { authId: "auth-7" };

function mockDb(options: { user?: unknown; postImages?: unknown[]; pets?: unknown[] } = {}) {
    const mocks = {
        public_users: {
            findUnique: vi.fn().mockResolvedValue("user" in options ? options.user : { id: 7, image: "auth-7/profile_1.jpg" }),
        },
        post_images: {
            findMany: vi.fn().mockResolvedValue(options.postImages ?? []),
        },
        pets: {
            findMany: vi.fn().mockResolvedValue(options.pets ?? []),
        },
    };
    return { db: mocks as unknown as Db, mocks };
}

describe("collectAccountImages", () => {
    it("自分の投稿の写真・猫の写真・プロフィール画像のパスを集める", async () => {
        const { db, mocks } = mockDb({
            postImages: [{ image_url: "auth-7/post-a/1.jpg" }, { image_url: "auth-7/post-b/1.jpg" }],
            pets: [{ image: "auth-7/pet_a.jpg" }],
        });

        await expect(collectAccountImages(db, actor)).resolves.toEqual({
            postImagePaths: ["auth-7/post-a/1.jpg", "auth-7/post-b/1.jpg"],
            petImagePaths: ["auth-7/pet_a.jpg"],
            profileImagePath: "auth-7/profile_1.jpg",
        });
        expect(mocks.public_users.findUnique).toHaveBeenCalledWith({
            where: { auth_id: "auth-7" },
            select: { id: true, image: true },
        });
        expect(mocks.post_images.findMany).toHaveBeenCalledWith({
            where: { posts: { user_id: 7 } },
            select: { image_url: true },
        });
        expect(mocks.pets.findMany).toHaveBeenCalledWith({
            where: { user_id: 7, image: { not: null } },
            select: { image: true },
        });
    });

    it("猫の写真の空文字は入れず、プロフィール画像が無ければ null", async () => {
        const { db } = mockDb({
            user: { id: 7, image: null },
            pets: [{ image: "" }, { image: "auth-7/pet_b.jpg" }],
        });

        await expect(collectAccountImages(db, actor)).resolves.toEqual({
            postImagePaths: [],
            petImagePaths: ["auth-7/pet_b.jpg"],
            profileImagePath: null,
        });
    });

    it("プロフィール画像の空文字も無いのと同じ", async () => {
        const { db } = mockDb({ user: { id: 7, image: "" } });

        await expect(collectAccountImages(db, actor)).resolves.toMatchObject({ profileImagePath: null });
    });

    it("public.users の行が無ければ空（それ以上 DB を読まない。退会はそのまま続けられる）", async () => {
        const { db, mocks } = mockDb({ user: null });

        await expect(collectAccountImages(db, actor)).resolves.toEqual({
            postImagePaths: [],
            petImagePaths: [],
            profileImagePath: null,
        });
        expect(mocks.post_images.findMany).not.toHaveBeenCalled();
        expect(mocks.pets.findMany).not.toHaveBeenCalled();
    });
});

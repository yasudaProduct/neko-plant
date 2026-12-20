import { describe, expect, it, vi } from "vitest";
import type { Db } from "@/core/db";
import { createPost, type CreatePostInput } from "@/core/post/create-post";
import { ErrorCode } from "@/core/result";
import { actor, me } from "./post-fixtures";

const path1 = `${actor.authId}/e2c1a6ab-0000-0000-0000-000000000000/1_post.jpg`;
const path2 = `${actor.authId}/e2c1a6ab-0000-0000-0000-000000000000/2_post.jpg`;

const validInput: CreatePostInput = {
    images: [{ path: path1, plantIds: [5] }],
    petIds: [3],
    comment: "テスト",
};

type MockOptions = {
    /** public.users の行。省略すると me */
    user?: unknown;
    /** plants.count の結果。省略すると、渡した ID がすべてある */
    plantCount?: number;
    /** pets.count の結果。省略すると、渡した ID がすべて自分の猫 */
    myPetCount?: number;
};

// 書き込みはトランザクションの中の tx だけで行う。db には書き込みのメソッドを置かない（呼ぶと落ちる）
function mockDb(options: MockOptions = {}) {
    const countIn = ({ where }: { where: { id: { in: number[] } } }) => Promise.resolve(where.id.in.length);
    const tx = {
        posts: { create: vi.fn().mockResolvedValue({ id: 99 }) },
        post_plants: { createMany: vi.fn() },
        post_pets: { createMany: vi.fn() },
        post_images: {
            create: vi.fn()
                .mockResolvedValueOnce({ id: 501 })
                .mockResolvedValueOnce({ id: 502 })
                .mockResolvedValueOnce({ id: 503 }),
        },
        post_image_plants: { createMany: vi.fn() },
    };
    const mocks = {
        public_users: {
            findUnique: vi.fn().mockResolvedValue("user" in options ? options.user : me),
        },
        plants: {
            count: options.plantCount === undefined ? vi.fn(countIn) : vi.fn().mockResolvedValue(options.plantCount),
        },
        pets: {
            count: options.myPetCount === undefined ? vi.fn(countIn) : vi.fn().mockResolvedValue(options.myPetCount),
        },
        $transaction: vi.fn((callback: (client: typeof tx) => unknown) => callback(tx)),
    };
    return { db: mocks as unknown as Db, mocks, tx };
}

describe("createPost", () => {
    it("投稿・植物・猫・画像・写真ごとの植物を1つのトランザクションで作り、再検証に使う値を返す", async () => {
        const { db, mocks, tx } = mockDb();

        const result = await createPost(db, actor, validInput);

        expect(result).toEqual({ ok: true, value: { postId: 99, plantIds: [5], aliasId: "neko_lover" } });
        expect(mocks.$transaction).toHaveBeenCalledTimes(1);
        expect(tx.posts.create).toHaveBeenCalledWith({ data: { user_id: 1, comment: "テスト" } });
        expect(tx.post_plants.createMany).toHaveBeenCalledWith({ data: [{ post_id: 99, plant_id: 5 }] });
        expect(tx.post_pets.createMany).toHaveBeenCalledWith({ data: [{ post_id: 99, pet_id: 3 }] });
        expect(tx.post_images.create).toHaveBeenCalledWith({ data: { post_id: 99, image_url: path1, order: 0 } });
        expect(tx.post_image_plants.createMany).toHaveBeenCalledWith({ data: [{ post_image_id: 501, plant_id: 5 }] });
    });

    it("同じ植物を2枚の写真に付けると、投稿の植物は1行、写真ごとの植物は2行にする", async () => {
        const { db, mocks, tx } = mockDb();

        const result = await createPost(db, actor, {
            ...validInput,
            images: [
                { path: path1, plantIds: [5] },
                { path: path2, plantIds: [5] },
            ],
        });

        expect(result.ok && result.value.plantIds).toEqual([5]);
        // 投稿単位では1つとして数える (和集合)
        expect(mocks.plants.count).toHaveBeenCalledWith({ where: { id: { in: [5] } } });
        expect(tx.post_plants.createMany).toHaveBeenCalledWith({ data: [{ post_id: 99, plant_id: 5 }] });
        // 写真単位では2行
        expect(tx.post_image_plants.createMany).toHaveBeenCalledWith({
            data: [
                { post_image_id: 501, plant_id: 5 },
                { post_image_id: 502, plant_id: 5 },
            ],
        });
        // order は配列の並び順
        expect(tx.post_images.create).toHaveBeenNthCalledWith(1, { data: { post_id: 99, image_url: path1, order: 0 } });
        expect(tx.post_images.create).toHaveBeenNthCalledWith(2, { data: { post_id: 99, image_url: path2, order: 1 } });
    });

    it("植物の無い写真があっても投稿でき、その写真の植物は作らない", async () => {
        const { db, tx } = mockDb();

        const result = await createPost(db, actor, {
            ...validInput,
            images: [
                { path: path1, plantIds: [5] },
                { path: path2, plantIds: [] }, // 猫だけの写真
            ],
        });

        expect(result.ok).toBe(true);
        expect(tx.post_images.create).toHaveBeenCalledTimes(2);
        expect(tx.post_image_plants.createMany).toHaveBeenCalledWith({ data: [{ post_image_id: 501, plant_id: 5 }] });
    });

    it("写真の中で重複した植物と、重複した猫は1つにする", async () => {
        const { db, mocks, tx } = mockDb();

        await createPost(db, actor, { ...validInput, images: [{ path: path1, plantIds: [5, 5] }], petIds: [3, 3] });

        expect(tx.post_image_plants.createMany).toHaveBeenCalledWith({ data: [{ post_image_id: 501, plant_id: 5 }] });
        expect(mocks.pets.count).toHaveBeenCalledWith({ where: { id: { in: [3] }, user_id: 1 } });
        expect(tx.post_pets.createMany).toHaveBeenCalledWith({ data: [{ post_id: 99, pet_id: 3 }] });
    });

    it.each([
        [" 窓辺で ", "窓辺で"],
        ["あ".repeat(500), "あ".repeat(500)],
        ["   ", null],
        ["", null],
        [null, null],
        [undefined, null],
    ])("コメント %j は %j として保存する (前後の空白を除き、空なら null)", async (comment, saved) => {
        const { db, tx } = mockDb();

        await createPost(db, actor, { ...validInput, comment });

        expect(tx.posts.create).toHaveBeenCalledWith({ data: { user_id: 1, comment: saved } });
    });

    describe("入力が正しくなければ、DB に書かずに VALIDATION_ERROR を返す", () => {
        it.each<[string, Record<string, unknown>, string]>([
            ["写真が無い", { images: [] }, "写真を1枚以上選択してください。"],
            ["写真のキーが無い", { images: undefined }, "写真を1枚以上選択してください。"],
            [
                "写真が4枚",
                { images: [1, 2, 3, 4].map((i) => ({ path: `${actor.authId}/uuid/${i}_post.jpg`, plantIds: [5] })) },
                "写真は最大3枚までです。",
            ],
            ["他人のフォルダのパス", { images: [{ path: "auth-2/uuid/1_post.jpg", plantIds: [5] }] }, "画像の指定が不正です。"],
            ["親のフォルダへ出るパス", { images: [{ path: `${actor.authId}/../auth-2/1_post.jpg`, plantIds: [5] }] }, "画像の指定が不正です。"],
            ["使えない文字を含むパス", { images: [{ path: `${actor.authId}/uuid/1_post @.jpg`, plantIds: [5] }] }, "画像の指定が不正です。"],
            ["重複したパス", { images: [{ path: path1, plantIds: [5] }, { path: path1, plantIds: [5] }] }, "画像の指定が不正です。"],
            ["文字列でないパス", { images: [{ path: 1, plantIds: [5] }] }, "画像の指定が不正です。"],
            ["配列でない植物", { images: [{ path: path1, plantIds: 5 }] }, "画像の指定が不正です。"],
            ["数でない植物", { images: [{ path: path1, plantIds: ["5"] }] }, "画像の指定が不正です。"],
            ["植物が1つも無い", { images: [{ path: path1, plantIds: [] }] }, "植物を1つ以上選択してください。"],
            ["1枚の写真の植物が6つ", { images: [{ path: path1, plantIds: [1, 2, 3, 4, 5, 6] }] }, "植物は最大5つまでです。"],
            [
                "写真ごとは5つ以内でも、和集合で6つ",
                { images: [{ path: path1, plantIds: [1, 2, 3] }, { path: path2, plantIds: [4, 5, 6] }] },
                "植物は最大5つまでです。",
            ],
            ["猫が無い", { petIds: [] }, "写っている猫を選択してください。"],
            ["猫が11匹", { petIds: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11] }, "猫は最大10匹までタグ付けできます。"],
            ["数でない猫", { petIds: ["3"] }, "入力内容を確認してください。"],
            ["501文字のコメント", { comment: "あ".repeat(501) }, "コメントは500文字以内で入力してください。"],
            ["文字列でないコメント", { comment: 1 }, "入力内容を確認してください。"],
        ])("%s", async (_, override, message) => {
            const { db, mocks } = mockDb();

            const result = await createPost(db, actor, { ...validInput, ...override } as CreatePostInput);

            expect(result).toEqual({ ok: false, error: { code: ErrorCode.VALIDATION_ERROR, message } });
            expect(mocks.plants.count).not.toHaveBeenCalled();
            expect(mocks.$transaction).not.toHaveBeenCalled();
        });

        it("オブジェクトでない入力", async () => {
            const { db, mocks } = mockDb();

            const result = await createPost(db, actor, null as unknown as CreatePostInput);

            expect(result).toEqual({ ok: false, error: { code: ErrorCode.VALIDATION_ERROR, message: "入力内容を確認してください。" } });
            expect(mocks.$transaction).not.toHaveBeenCalled();
        });
    });

    it("無い植物を指定したら NOT_FOUND", async () => {
        const { db, mocks } = mockDb({ plantCount: 0 });

        const result = await createPost(db, actor, validInput);

        expect(result).toEqual({ ok: false, error: { code: ErrorCode.NOT_FOUND, message: "植物が見つかりません。" } });
        expect(mocks.$transaction).not.toHaveBeenCalled();
    });

    it("自分の飼い猫でない猫を指定したら NOT_FOUND", async () => {
        const { db, mocks } = mockDb({ myPetCount: 0 });

        const result = await createPost(db, actor, validInput);

        expect(result).toEqual({ ok: false, error: { code: ErrorCode.NOT_FOUND, message: "飼い猫が見つかりません。" } });
        expect(mocks.pets.count).toHaveBeenCalledWith({ where: { id: { in: [3] }, user_id: 1 } });
        expect(mocks.$transaction).not.toHaveBeenCalled();
    });

    it.each([1.5, 0, -1, 2 ** 31])("ID として正しくない植物 (%s) は、DB に問い合わせずに NOT_FOUND", async (plantId) => {
        const { db, mocks } = mockDb();

        const result = await createPost(db, actor, { ...validInput, images: [{ path: path1, plantIds: [plantId] }] });

        expect(result).toEqual({ ok: false, error: { code: ErrorCode.NOT_FOUND, message: "植物が見つかりません。" } });
        expect(mocks.plants.count).not.toHaveBeenCalled();
        expect(mocks.$transaction).not.toHaveBeenCalled();
    });

    it.each([1.5, 0, -1, 2 ** 31])("ID として正しくない猫 (%s) は、DB に問い合わせずに NOT_FOUND", async (petId) => {
        const { db, mocks } = mockDb();

        const result = await createPost(db, actor, { ...validInput, petIds: [petId] });

        expect(result).toEqual({ ok: false, error: { code: ErrorCode.NOT_FOUND, message: "飼い猫が見つかりません。" } });
        expect(mocks.pets.count).not.toHaveBeenCalled();
        expect(mocks.$transaction).not.toHaveBeenCalled();
    });

    it("public.users の行が無ければ、入力を確かめずに AUTH_REQUIRED", async () => {
        const { db, mocks } = mockDb({ user: null });

        const result = await createPost(db, actor, { ...validInput, images: [] });

        expect(result).toEqual({ ok: false, error: { code: ErrorCode.AUTH_REQUIRED, message: "ユーザーが見つかりません。" } });
        expect(mocks.public_users.findUnique).toHaveBeenCalledWith(expect.objectContaining({ where: { auth_id: "auth-1" } }));
        expect(mocks.plants.count).not.toHaveBeenCalled();
    });

    it("DB の失敗は throw する (通知は呼び出し側で行う)", async () => {
        const { db, tx } = mockDb();
        tx.post_pets.createMany.mockRejectedValue(new Error("DB down"));

        await expect(createPost(db, actor, validInput)).rejects.toThrow("DB down");
    });
});

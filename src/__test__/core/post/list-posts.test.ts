import { describe, expect, it } from "vitest";
import { MAX_PAGE_SIZE } from "@/core/pagination";
import { listPosts, type ListPostsInput } from "@/core/post/list-posts";
import { actor, mockDb, postData, postRow } from "./post-fixtures";

describe("listPosts", () => {
    describe("返す形", () => {
        it("投稿を core の形にして、総数と一緒に返す (画像は Storage の中のパスのまま)", async () => {
            const { db } = mockDb({ totalCount: 21 });

            const result = await listPosts(db, actor, {});

            expect(result).toEqual({ posts: [postData], totalCount: 21 });
        });

        it("コメント・画像・猫種が無いところは undefined にする (画像の空文字も「なし」)", async () => {
            const { db } = mockDb({
                rows: [postRow({
                    comment: null,
                    users: { id: 2, alias_id: "other", name: "ほかの人", image: null },
                    post_pets: [{ pets: { id: 4, name: "タマ", image: "", neko: null } }],
                })],
            });

            const [post] = (await listPosts(db, actor, {})).posts;

            expect(post.comment).toBeUndefined();
            expect(post.user.imagePath).toBeUndefined();
            expect(post.pets[0].imagePath).toBeUndefined();
            expect(post.pets[0].neko).toBeUndefined();
        });

        it("共存実績が無い植物の猫の数は 0 にする", async () => {
            const { db } = mockDb({ coexistence: [] });

            const [post] = (await listPosts(db, actor, {})).posts;

            expect(post.plants).toEqual([{ id: 5, name: "パキラ", catCount: 0 }]);
        });

        it("写っている植物の共存実績を、重複を除いて1回でまとめて数える", async () => {
            const { db, mocks } = mockDb({
                rows: [
                    postRow({ id: 10, post_plants: [{ plants: { id: 5, name: "パキラ" } }, { plants: { id: 8, name: "モンステラ" } }] }),
                    postRow({ id: 11, post_plants: [{ plants: { id: 5, name: "パキラ" } }] }),
                ],
                coexistence: [
                    { plant_id: 5, post_count: BigInt(6), cat_count: BigInt(4) },
                    { plant_id: 8, post_count: BigInt(2), cat_count: BigInt(1) },
                ],
            });

            const { posts } = await listPosts(db, actor, {});

            expect(mocks.$queryRaw).toHaveBeenCalledTimes(1);
            expect(mocks.$queryRaw.mock.calls[0][0].values).toEqual([5, 8]);
            expect(posts[0].plants.map((plant) => plant.catCount)).toEqual([4, 1]);
            expect(posts[1].plants.map((plant) => plant.catCount)).toEqual([4]);
        });

        it("投稿が無ければ、共存実績を数えずに空を返す", async () => {
            const { db, mocks } = mockDb({ rows: [] });

            await expect(listPosts(db, actor, {})).resolves.toEqual({ posts: [], totalCount: 0 });
            expect(mocks.$queryRaw).not.toHaveBeenCalled();
        });
    });

    describe("ログインしたユーザー", () => {
        it("自分のいいねだけを読み、いいね済みと自分の投稿かを判定する", async () => {
            const { db, mocks } = mockDb();

            const [post] = (await listPosts(db, actor, {})).posts;

            expect(mocks.public_users.findUnique).toHaveBeenCalledWith(
                expect.objectContaining({ where: { auth_id: "auth-1" } }),
            );
            expect(mocks.posts.findMany.mock.calls[0][0].select.post_likes.where).toEqual({ user_id: 1 });
            expect(post.likedByMe).toBe(true);
            expect(post.isMine).toBe(true);
        });

        it("ほかの人の投稿は isMine を false にする", async () => {
            const { db } = mockDb({
                rows: [postRow({ users: { id: 2, alias_id: "other", name: "ほかの人", image: null }, post_likes: [] })],
            });

            const [post] = (await listPosts(db, actor, {})).posts;

            expect(post.isMine).toBe(false);
            expect(post.likedByMe).toBe(false);
        });

        it("未ログインなら public.users を引かず、どの行にも当たらない user_id でいいねを読む", async () => {
            const { db, mocks } = mockDb({ rows: [postRow({ post_likes: [] })] });

            const [post] = (await listPosts(db, null, {})).posts;

            expect(mocks.public_users.findUnique).not.toHaveBeenCalled();
            expect(mocks.posts.findMany.mock.calls[0][0].select.post_likes.where).toEqual({ user_id: -1 });
            // 投稿者の id が 1 でも、未ログインなら自分の投稿ではない
            expect(post.isMine).toBe(false);
            expect(post.likedByMe).toBe(false);
        });

        it("public.users の行が無いユーザーは、未ログインと同じに扱う", async () => {
            const { db, mocks } = mockDb({ user: null, rows: [postRow({ post_likes: [] })] });

            const [post] = (await listPosts(db, actor, {})).posts;

            expect(mocks.posts.findMany.mock.calls[0][0].select.post_likes.where).toEqual({ user_id: -1 });
            expect(post.isMine).toBe(false);
        });
    });

    describe("絞り込み", () => {
        const searchByQuery = (query: string) => ({
            OR: [
                { comment: { contains: query, mode: "insensitive" } },
                { post_plants: { some: { plants: { name: { contains: query, mode: "insensitive" } } } } },
            ],
        });

        it.each<[string, ListPostsInput, unknown]>([
            ["条件なし (フィード)", {}, {}],
            ["植物", { plantId: 5 }, { AND: [{ post_plants: { some: { plant_id: 5 } } }] }],
            ["ユーザー", { userId: 1 }, { AND: [{ user_id: 1 }] }],
            ["検索語 (植物名かコメント)", { query: "パキラ" }, { AND: [searchByQuery("パキラ")] }],
            ["猫種", { nekoSpeciesId: 2 }, { AND: [{ post_pets: { some: { pets: { neko_id: 2 } } } }] }],
            [
                "検索語と猫種 (両方に当たるもの)",
                { query: "パキラ", nekoSpeciesId: 2 },
                { AND: [searchByQuery("パキラ"), { post_pets: { some: { pets: { neko_id: 2 } } } }] },
            ],
            ["前後の空白を取った検索語", { query: "  パキラ　" }, { AND: [searchByQuery("パキラ")] }],
            ["空白だけの検索語は絞り込まない", { query: "   " }, {}],
            ["null の条件は指定なしとして扱う", { nekoSpeciesId: null as unknown as number }, {}],
        ])("%s", async (_, input, where) => {
            const { db, mocks } = mockDb();

            await listPosts(db, actor, input);

            expect(mocks.posts.count).toHaveBeenCalledWith({ where });
            expect(mocks.posts.findMany).toHaveBeenCalledWith(expect.objectContaining({ where }));
        });

        it.each<[string, ListPostsInput]>([
            ["小数の植物 ID", { plantId: 1.5 }],
            ["0 のユーザー ID", { userId: 0 }],
            ["integer の範囲を超える猫種の ID", { nekoSpeciesId: 2 ** 31 }],
            ["文字列の植物 ID", { plantId: "5" as unknown as number }],
        ])("ID として正しくない値 (%s) なら、DB に問い合わせずに空を返す", async (_, input) => {
            const { db, mocks } = mockDb();

            await expect(listPosts(db, actor, input)).resolves.toEqual({ posts: [], totalCount: 0 });
            expect(mocks.posts.count).not.toHaveBeenCalled();
            expect(mocks.posts.findMany).not.toHaveBeenCalled();
            expect(mocks.public_users.findUnique).not.toHaveBeenCalled();
        });
    });

    describe("ページング", () => {
        it("新しい順に、page と pageSize から skip と take を決める", async () => {
            const { db, mocks } = mockDb();

            await listPosts(db, actor, { page: 3, pageSize: 10 });

            expect(mocks.posts.findMany).toHaveBeenCalledWith(expect.objectContaining({
                orderBy: { created_at: "desc" },
                skip: 20,
                take: 10,
            }));
        });

        it.each<[string, ListPostsInput, number, number]>([
            ["省略したら 1 ページ目の 12 件", {}, 0, 12],
            ["0 ページ目は 1 ページ目にする", { page: 0, pageSize: 12 }, 0, 12],
            [`pageSize は ${MAX_PAGE_SIZE} 件までにする`, { page: 1, pageSize: 1000 }, 0, MAX_PAGE_SIZE],
            ["数でない pageSize は 12 件にする", { page: 2, pageSize: Number.NaN }, 12, 12],
        ])("%s", async (_, input, skip, take) => {
            const { db, mocks } = mockDb();

            await listPosts(db, actor, input);

            expect(mocks.posts.findMany).toHaveBeenCalledWith(expect.objectContaining({ skip, take }));
        });
    });
});

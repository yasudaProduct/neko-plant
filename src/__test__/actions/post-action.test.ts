import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
    createPost,
    deletePost,
    getFeedPosts,
    getPost,
    getPostsByPlant,
    getPostsByUser,
    getSiteStats,
    searchPosts,
    togglePostLike,
} from '@/actions/post-action';
import type { Db } from '@/core/db';
import { createPost as createPostCore } from '@/core/post/create-post';
import { deletePost as deletePostCore } from '@/core/post/delete-post';
import { getPost as getPostCore } from '@/core/post/get-post';
import { getSiteStats as getSiteStatsCore } from '@/core/post/get-site-stats';
import { listPosts } from '@/core/post/list-posts';
import { togglePostLike as togglePostLikeCore } from '@/core/post/toggle-post-like';
import type { PostData } from '@/core/post/types';
import { fail, ok } from '@/core/result';
import { STORAGE_PATH } from '@/lib/const';
import { getActor } from '@/lib/core-adapter';
import { getPrisma } from '@/lib/prisma';
import { reportError } from '@/lib/report-error';
import { createClient as createAdminClient } from '@supabase/supabase-js';
import { revalidatePath } from 'next/cache';
import { ActionErrorCode } from '@/types/common';

// 投稿の中身（入力の検証・認可・DB の読み書き）は core のテスト（src/__test__/core/post/）で確かめる。
// ここでは、ログインしたユーザーと入力を core に渡すことと、core の結果の変換だけを見る。
// 変換は、読み取りなら画像のパスを公開 URL にすること、書き込みならページの再検証・Storage の画像の削除・エラーの通知
vi.mock('@/lib/prisma', () => ({
    getPrisma: vi.fn(),
}));

// getActor だけを差し替え、core のエラーを ActionResult に変える toActionResult は本物を使う
vi.mock('@/lib/core-adapter', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@/lib/core-adapter')>()),
    getActor: vi.fn(),
}));

vi.mock('@/lib/supabase/server', () => ({
    createClient: vi.fn(),
}));

vi.mock('@/core/post/list-posts', () => ({
    listPosts: vi.fn(),
}));

vi.mock('@/core/post/get-post', () => ({
    getPost: vi.fn(),
}));

vi.mock('@/core/post/get-site-stats', () => ({
    getSiteStats: vi.fn(),
}));

vi.mock('@/core/post/create-post', () => ({
    createPost: vi.fn(),
}));

vi.mock('@/core/post/delete-post', () => ({
    deletePost: vi.fn(),
}));

vi.mock('@/core/post/toggle-post-like', () => ({
    togglePostLike: vi.fn(),
}));

// service_role クライアント (@supabase/supabase-js) のモック。
// deletePost がストレージ削除に使うため createClient のみ差し替える。
vi.mock('@supabase/supabase-js', async (importOriginal) => {
    const actual = await importOriginal<typeof import('@supabase/supabase-js')>();
    return {
        ...actual,
        createClient: vi.fn(),
    };
});

vi.mock('next/cache', () => ({
    revalidatePath: vi.fn(),
}));

vi.mock('@/lib/report-error', () => ({
    reportError: vi.fn(),
}));

/** core に渡す db。中身は core のテストで確かめるので、ここでは getPrisma() の db がそのまま渡ることだけを見る */
const db = {} as Db;
const actor = { authId: 'test-auth-id' };

/** service_role クライアントのストレージ削除をモックする (deletePost用) */
function mockAdminStorage(error: unknown = null) {
    const remove = vi.fn().mockResolvedValue({ error });
    const client = {
        storage: {
            from: vi.fn().mockReturnValue({ remove }),
        },
    };
    vi.mocked(createAdminClient).mockReturnValue(
        client as unknown as ReturnType<typeof createAdminClient>
    );
    return { client, remove };
}

describe('Post Actions', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        vi.mocked(getPrisma).mockReturnValue(db);
        vi.mocked(getActor).mockResolvedValue(actor);
    });

    describe('読み取り', () => {
        /** core が返す投稿 (画像は Storage の中のパス) */
        const postData: PostData = {
            id: 10,
            comment: 'テスト投稿',
            createdAt: new Date('2026-07-01'),
            imagePaths: ['auth/10/1_a.png', 'auth/10/2_b.png'],
            plants: [{ id: 5, name: 'パキラ', catCount: 4 }],
            pets: [{ id: 3, name: 'ミケ', imagePath: 'auth/mike.png', neko: { id: 1, name: '雑種' } }],
            user: { aliasId: 'testuser', name: 'テストユーザー', imagePath: 'auth/profile.png' },
            likeCount: 2,
            likedByMe: true,
            isMine: true,
        };

        describe('getFeedPosts', () => {
            it('ログインしたユーザーと page・pageSize を core に渡し、画像のパスを公開 URL にして返す', async () => {
                vi.mocked(getActor).mockResolvedValue(actor);
                vi.mocked(listPosts).mockResolvedValue({ posts: [postData], totalCount: 21 });

                const result = await getFeedPosts(2, 10);

                expect(listPosts).toHaveBeenCalledWith(db, actor, { page: 2, pageSize: 10 });
                expect(result).toEqual({
                    totalCount: 21,
                    posts: [{
                        id: 10,
                        comment: 'テスト投稿',
                        createdAt: new Date('2026-07-01'),
                        imageUrls: [STORAGE_PATH.POST + 'auth/10/1_a.png', STORAGE_PATH.POST + 'auth/10/2_b.png'],
                        plants: [{ id: 5, name: 'パキラ', catCount: 4 }],
                        pets: [{ id: 3, name: 'ミケ', imageSrc: STORAGE_PATH.USER_PET + 'auth/mike.png', neko: { id: 1, name: '雑種' } }],
                        user: { aliasId: 'testuser', name: 'テストユーザー', imageSrc: STORAGE_PATH.USER_PROFILE + 'auth/profile.png' },
                        likeCount: 2,
                        likedByMe: true,
                        isMine: true,
                    }],
                });
                // 画面に渡す投稿には、core の画像のパスを含めない
                expect(result.posts[0]).not.toHaveProperty('imagePaths');
            });

            it('画像のパスが無ければ、画像の URL も undefined にする', async () => {
                vi.mocked(getActor).mockResolvedValue(actor);
                vi.mocked(listPosts).mockResolvedValue({
                    posts: [{
                        ...postData,
                        pets: [{ id: 3, name: 'ミケ' }],
                        user: { aliasId: 'testuser', name: 'テストユーザー' },
                    }],
                    totalCount: 1,
                });

                const [post] = (await getFeedPosts()).posts;

                expect(post.pets[0].imageSrc).toBeUndefined();
                expect(post.user.imageSrc).toBeUndefined();
            });

            it('未ログインなら actor を null で渡し、page と pageSize は既定の 1 と 12 にする', async () => {
                vi.mocked(getActor).mockResolvedValue(null);
                vi.mocked(listPosts).mockResolvedValue({ posts: [], totalCount: 0 });

                const result = await getFeedPosts();

                expect(listPosts).toHaveBeenCalledWith(db, null, { page: 1, pageSize: 12 });
                expect(result).toEqual({ posts: [], totalCount: 0 });
            });
        });

        describe('絞り込みのある一覧', () => {
            it.each([
                ['getPostsByPlant', () => getPostsByPlant(5, 2, 4), { plantId: 5, page: 2, pageSize: 4 }],
                ['getPostsByUser', () => getPostsByUser(1, 1, 30), { userId: 1, page: 1, pageSize: 30 }],
                ['searchPosts', () => searchPosts('パキラ', 2, 3, 12), { query: 'パキラ', nekoSpeciesId: 2, page: 3, pageSize: 12 }],
                ['searchPosts (猫種なし)', () => searchPosts('パキラ'), { query: 'パキラ', nekoSpeciesId: undefined, page: 1, pageSize: 12 }],
            ])('%s は絞り込みの条件を core に渡す', async (_, call, input) => {
                vi.mocked(getActor).mockResolvedValue(actor);
                vi.mocked(listPosts).mockResolvedValue({ posts: [postData], totalCount: 1 });

                const result = await call();

                expect(listPosts).toHaveBeenCalledWith(db, actor, input);
                expect(result.posts[0].imageUrls[0]).toBe(STORAGE_PATH.POST + 'auth/10/1_a.png');
            });
        });

        describe('getPost', () => {
            it('ログインしたユーザーと投稿の ID を core に渡し、画像のパスを公開 URL にして返す', async () => {
                vi.mocked(getActor).mockResolvedValue(actor);
                vi.mocked(getPostCore).mockResolvedValue(postData);

                const result = await getPost(10);

                expect(getPostCore).toHaveBeenCalledWith(db, actor, { postId: 10 });
                expect(result?.imageUrls).toEqual([STORAGE_PATH.POST + 'auth/10/1_a.png', STORAGE_PATH.POST + 'auth/10/2_b.png']);
                expect(result?.user.imageSrc).toBe(STORAGE_PATH.USER_PROFILE + 'auth/profile.png');
            });

            it('投稿が無ければ undefined を返す', async () => {
                vi.mocked(getActor).mockResolvedValue(null);
                vi.mocked(getPostCore).mockResolvedValue(null);

                await expect(getPost(999)).resolves.toBeUndefined();
            });
        });

        describe('getSiteStats', () => {
            it('getPrisma() の db で core の集計を呼び、その結果を返す', async () => {
                const stats = { postCount: 30, catCount: 9, plantCount: 15 };
                vi.mocked(getSiteStatsCore).mockResolvedValue(stats);

                const result = await getSiteStats();

                expect(getSiteStatsCore).toHaveBeenCalledWith(db);
                expect(result).toEqual(stats);
            });
        });
    });

    describe('createPost', () => {
        const input = {
            images: [{ path: 'test-auth-id/uuid/1_post.jpg', plantIds: [5, 8] }],
            petIds: [3],
            comment: 'テスト',
        };

        it('未ログインの場合は core を呼ばずに AUTH_REQUIRED', async () => {
            vi.mocked(getActor).mockResolvedValue(null);

            const result = await createPost(input);

            expect(result).toEqual({ success: false, code: ActionErrorCode.AUTH_REQUIRED, message: 'ログインが必要です。' });
            expect(createPostCore).not.toHaveBeenCalled();
        });

        it('ログインしたユーザーと入力を core に渡し、トップ・植物・プロフィールのページを再検証する', async () => {
            vi.mocked(createPostCore).mockResolvedValue(ok({ postId: 99, plantIds: [5, 8], aliasId: 'testuser' }));

            const result = await createPost(input);

            expect(createPostCore).toHaveBeenCalledWith(db, actor, input);
            expect(result).toEqual({ success: true, message: '投稿しました。', data: { postId: 99 } });
            expect(vi.mocked(revalidatePath).mock.calls.map(([path]) => path)).toEqual([
                '/',
                '/plants/5',
                '/plants/8',
                '/testuser',
            ]);
        });

        it('core の業務上のエラーは、コードとメッセージをそのまま返し、再検証も通知もしない', async () => {
            vi.mocked(createPostCore).mockResolvedValue(fail(ActionErrorCode.VALIDATION_ERROR, '写真は最大3枚までです。'));

            const result = await createPost(input);

            expect(result).toEqual({ success: false, code: ActionErrorCode.VALIDATION_ERROR, message: '写真は最大3枚までです。' });
            expect(revalidatePath).not.toHaveBeenCalled();
            expect(reportError).not.toHaveBeenCalled();
        });

        it('core が throw したら通知して INTERNAL_SERVER_ERROR', async () => {
            const error = new Error('DB down');
            vi.mocked(createPostCore).mockRejectedValue(error);

            const result = await createPost(input);

            expect(result).toEqual({ success: false, code: ActionErrorCode.INTERNAL_SERVER_ERROR, message: '投稿に失敗しました。' });
            expect(reportError).toHaveBeenCalledWith(error, { scope: 'createPost', imageCount: 1 });
        });
    });

    describe('deletePost', () => {
        const deleted = { imagePaths: ['test-auth-id/10/1_a.png', 'test-auth-id/10/2_b.png'], plantIds: [5], aliasId: 'testuser' };

        it('未ログインの場合は core を呼ばずに AUTH_REQUIRED', async () => {
            vi.mocked(getActor).mockResolvedValue(null);

            const result = await deletePost(10);

            expect(result).toEqual({ success: false, code: ActionErrorCode.AUTH_REQUIRED, message: 'ログインが必要です。' });
            expect(deletePostCore).not.toHaveBeenCalled();
        });

        it('core で消したあと、画像を service_role で Storage から消し、ページを再検証する', async () => {
            const { client, remove } = mockAdminStorage();
            vi.mocked(deletePostCore).mockResolvedValue(ok(deleted));

            const result = await deletePost(10);

            expect(deletePostCore).toHaveBeenCalledWith(db, actor, { postId: 10 });
            expect(result).toEqual({ success: true, message: '投稿を削除しました。' });
            expect(createAdminClient).toHaveBeenCalledWith(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);
            expect(client.storage.from).toHaveBeenCalledWith('posts');
            expect(remove).toHaveBeenCalledWith(deleted.imagePaths);
            expect(vi.mocked(revalidatePath).mock.calls.map(([path]) => path)).toEqual(['/', '/plants/5', '/testuser']);
        });

        it('画像が無ければ Storage は呼ばない', async () => {
            vi.mocked(deletePostCore).mockResolvedValue(ok({ ...deleted, imagePaths: [] }));

            const result = await deletePost(10);

            expect(result.success).toBe(true);
            expect(createAdminClient).not.toHaveBeenCalled();
        });

        it('Storage の削除に失敗しても投稿の削除は成功として返し、失敗を通知する', async () => {
            const storageError = { message: 'storage down' };
            mockAdminStorage(storageError);
            vi.mocked(deletePostCore).mockResolvedValue(ok(deleted));

            const result = await deletePost(10);

            expect(result.success).toBe(true);
            expect(reportError).toHaveBeenCalledWith(storageError, { scope: 'deletePost.storage', postId: 10, imageCount: 2 });
        });

        it('core の業務上のエラー (他人の投稿など) は、そのまま返し、Storage も再検証も触らない', async () => {
            vi.mocked(deletePostCore).mockResolvedValue(fail(ActionErrorCode.NOT_FOUND, '投稿が見つかりません。'));

            const result = await deletePost(10);

            expect(result).toEqual({ success: false, code: ActionErrorCode.NOT_FOUND, message: '投稿が見つかりません。' });
            expect(createAdminClient).not.toHaveBeenCalled();
            expect(revalidatePath).not.toHaveBeenCalled();
        });

        it('core が throw したら通知して INTERNAL_SERVER_ERROR', async () => {
            const error = new Error('DB down');
            vi.mocked(deletePostCore).mockRejectedValue(error);

            const result = await deletePost(10);

            expect(result).toEqual({ success: false, code: ActionErrorCode.INTERNAL_SERVER_ERROR, message: '投稿の削除に失敗しました。' });
            expect(reportError).toHaveBeenCalledWith(error, { scope: 'deletePost', postId: 10 });
        });
    });

    describe('togglePostLike', () => {
        it('未ログインの場合は core を呼ばずに AUTH_REQUIRED', async () => {
            vi.mocked(getActor).mockResolvedValue(null);

            const result = await togglePostLike(10);

            expect(result).toEqual({ success: false, code: ActionErrorCode.AUTH_REQUIRED, message: 'いいねするにはログインしてください。' });
            expect(togglePostLikeCore).not.toHaveBeenCalled();
        });

        it('ログインしたユーザーと投稿の ID を core に渡し、切り替えたあとの状態を返す', async () => {
            vi.mocked(togglePostLikeCore).mockResolvedValue(ok({ liked: true, likeCount: 3 }));

            const result = await togglePostLike(10);

            expect(togglePostLikeCore).toHaveBeenCalledWith(db, actor, { postId: 10 });
            expect(result).toEqual({ success: true, data: { liked: true, likeCount: 3 } });
        });

        it('core の業務上のエラーは、そのまま返す', async () => {
            vi.mocked(togglePostLikeCore).mockResolvedValue(fail(ActionErrorCode.NOT_FOUND, '投稿が見つかりません。'));

            const result = await togglePostLike(10);

            expect(result).toEqual({ success: false, code: ActionErrorCode.NOT_FOUND, message: '投稿が見つかりません。' });
        });

        it('core が throw したら通知して INTERNAL_SERVER_ERROR', async () => {
            const error = new Error('DB down');
            vi.mocked(togglePostLikeCore).mockRejectedValue(error);

            const result = await togglePostLike(10);

            expect(result).toEqual({ success: false, code: ActionErrorCode.INTERNAL_SERVER_ERROR, message: 'いいねに失敗しました。' });
            expect(reportError).toHaveBeenCalledWith(error, { scope: 'togglePostLike', postId: 10 });
        });
    });
});

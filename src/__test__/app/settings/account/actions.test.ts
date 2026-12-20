import { describe, it, expect, vi, beforeEach } from 'vitest';
import { deleteUser } from '@/app/settings/account/actions';
import type { Db } from '@/core/db';
import { collectAccountImages } from '@/core/user/collect-account-images';
import { getActor } from '@/lib/core-adapter';
import { getPrisma } from '@/lib/prisma';
import { reportError } from '@/lib/report-error';
import { createClient as createAdminClient } from '@supabase/supabase-js';
import { revalidatePath } from 'next/cache';
import { ActionErrorCode } from '@/types/common';

// 退会。消す画像のパスは core（collectAccountImages）で集める（中身は src/__test__/core/user/collect-account-images.test.ts）。
// ここでは、Auth のユーザーを消してから Storage の画像を消す順番と、失敗したときの扱いを見る

vi.mock('@/lib/prisma', () => ({
    getPrisma: vi.fn(),
}));

vi.mock('@/lib/core-adapter', () => ({
    getActor: vi.fn(),
}));

vi.mock('@/core/user/collect-account-images', () => ({
    collectAccountImages: vi.fn(),
}));

// service_role クライアント (@supabase/supabase-js) の createClient だけを差し替える
vi.mock('@supabase/supabase-js', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@supabase/supabase-js')>()),
    createClient: vi.fn(),
}));

vi.mock('next/cache', () => ({
    revalidatePath: vi.fn(),
}));

vi.mock('@/lib/report-error', () => ({
    reportError: vi.fn(),
}));

const db = { tag: 'db' } as unknown as Db;
const actor = { authId: 'auth-7' };

const images = {
    postImagePaths: ['auth-7/10/1_a.png', 'auth-7/10/2_b.png'],
    petImagePaths: ['auth-7/pet_a.jpg'],
    profileImagePath: 'auth-7/profile_1.jpg',
};

const internalError = { success: false, code: ActionErrorCode.INTERNAL_SERVER_ERROR, message: 'アカウントの削除に失敗しました。' };

/** service_role クライアントをモックする。Storage は、バケットの名前を渡すと、そのバケットの remove の結果を返す */
function mockAdmin(options: { authError?: unknown; storageErrors?: Record<string, unknown> } = {}) {
    const deleteAuthUser = vi.fn().mockResolvedValue({ data: {}, error: options.authError ?? null });
    const remove = vi.fn();
    const from = vi.fn((bucket: string) => ({
        remove: (paths: string[]) => {
            remove(bucket, paths);
            return Promise.resolve({ data: [], error: options.storageErrors?.[bucket] ?? null });
        },
    }));
    const client = { auth: { admin: { deleteUser: deleteAuthUser } }, storage: { from } };
    vi.mocked(createAdminClient).mockReturnValue(client as unknown as ReturnType<typeof createAdminClient>);
    return { deleteAuthUser, remove };
}

describe('deleteUser', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        vi.mocked(getPrisma).mockReturnValue(db);
        vi.mocked(getActor).mockResolvedValue(actor);
        vi.mocked(collectAccountImages).mockResolvedValue(images);
    });

    it('未ログインなら、画像を集めず、何も消さずに AUTH_REQUIRED', async () => {
        vi.mocked(getActor).mockResolvedValue(null);

        const result = await deleteUser();

        expect(result).toEqual({ success: false, code: ActionErrorCode.AUTH_REQUIRED, message: 'ログインが必要です。' });
        expect(collectAccountImages).not.toHaveBeenCalled();
        expect(createAdminClient).not.toHaveBeenCalled();
    });

    it('行が消える前に画像を集め、Auth のユーザーを消してから、投稿・猫・プロフィールの画像を Storage から消す', async () => {
        const { deleteAuthUser, remove } = mockAdmin();

        const result = await deleteUser();

        expect(result).toEqual({ success: true, message: 'アカウントを削除しました。' });
        expect(collectAccountImages).toHaveBeenCalledWith(db, actor);
        expect(createAdminClient).toHaveBeenCalledWith(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);
        expect(deleteAuthUser).toHaveBeenCalledWith('auth-7');
        // 画像は、行が消える（Auth のユーザーを消す）前に集めておく
        expect(vi.mocked(collectAccountImages).mock.invocationCallOrder[0])
            .toBeLessThan(deleteAuthUser.mock.invocationCallOrder[0]);
        expect(remove.mock.calls).toEqual([
            ['posts', images.postImagePaths],
            ['user_pets', images.petImagePaths],
            ['user_profiles', [images.profileImagePath]],
        ]);
        expect(deleteAuthUser.mock.invocationCallOrder[0]).toBeLessThan(remove.mock.invocationCallOrder[0]);
        expect(revalidatePath).toHaveBeenCalledWith('/');
        expect(reportError).not.toHaveBeenCalled();
    });

    it('画像が無いバケットは呼ばない', async () => {
        const { deleteAuthUser, remove } = mockAdmin();
        vi.mocked(collectAccountImages).mockResolvedValue({ postImagePaths: [], petImagePaths: [], profileImagePath: null });

        const result = await deleteUser();

        expect(result.success).toBe(true);
        expect(deleteAuthUser).toHaveBeenCalledWith('auth-7');
        expect(remove).not.toHaveBeenCalled();
    });

    it('Auth のユーザーを消せなければ、通知して失敗を返し、画像は消さない', async () => {
        const authError = { message: 'auth down' };
        const { remove } = mockAdmin({ authError });

        const result = await deleteUser();

        expect(result).toEqual(internalError);
        expect(reportError).toHaveBeenCalledWith(authError, { scope: 'deleteAccount.authUser' });
        expect(remove).not.toHaveBeenCalled();
        expect(revalidatePath).not.toHaveBeenCalled();
    });

    it('Storage の削除に失敗しても、退会は成功として返し、失敗したバケットを通知して残りのバケットも消す', async () => {
        const storageError = { message: 'storage down' };
        const { remove } = mockAdmin({ storageErrors: { user_pets: storageError } });

        const result = await deleteUser();

        expect(result).toEqual({ success: true, message: 'アカウントを削除しました。' });
        expect(reportError).toHaveBeenCalledTimes(1);
        expect(reportError).toHaveBeenCalledWith(storageError, { scope: 'deleteAccount.storage', bucket: 'user_pets', pathCount: 1 });
        expect(remove.mock.calls.map(([bucket]) => bucket)).toEqual(['posts', 'user_pets', 'user_profiles']);
    });

    it('画像を集めるところで throw したら、通知して失敗を返し、Auth のユーザーは消さない', async () => {
        const error = new Error('DB down');
        vi.mocked(collectAccountImages).mockRejectedValue(error);

        const result = await deleteUser();

        expect(result).toEqual(internalError);
        expect(reportError).toHaveBeenCalledWith(error, { scope: 'deleteAccount' });
        expect(createAdminClient).not.toHaveBeenCalled();
    });
});

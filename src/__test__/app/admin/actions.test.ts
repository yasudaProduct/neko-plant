import { describe, it, expect, vi, beforeEach } from 'vitest';
import { updateUserRole } from '@/app/admin/actions';
import { updateUserRole as updateUserRoleCore } from '@/core/admin/update-user-role';
import type { Db } from '@/core/db';
import { fail, ok } from '@/core/result';
import { getActor } from '@/lib/core-adapter';
import { getPrisma } from '@/lib/prisma';
import { reportError } from '@/lib/report-error';
import { revalidatePath } from 'next/cache';
import { ActionErrorCode } from '@/types/common';

// 管理画面の権限の変更。管理者かどうか・権限の値・相手がいるかは core が確かめる
// （中身は src/__test__/core/admin/update-user-role.test.ts）。
// ここでは、ログインしたユーザーと入力を core に渡すことと、core の結果の変換（再検証とエラーの通知）だけを見る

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

vi.mock('@/core/admin/update-user-role', () => ({
    updateUserRole: vi.fn(),
}));

vi.mock('next/cache', () => ({
    revalidatePath: vi.fn(),
}));

vi.mock('@/lib/report-error', () => ({
    reportError: vi.fn(),
}));

/** core に渡す db。中身は core のテストで確かめるので、ここでは getPrisma() の db がそのまま渡ることだけを見る */
const db = {} as Db;
const actor = { authId: 'auth-admin' };

describe('updateUserRole', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        vi.mocked(getPrisma).mockReturnValue(db);
        vi.mocked(getActor).mockResolvedValue(actor);
    });

    it('未ログインの場合は core を呼ばずに AUTH_REQUIRED', async () => {
        vi.mocked(getActor).mockResolvedValue(null);

        const result = await updateUserRole(2, 'admin');

        expect(result).toEqual({ success: false, code: ActionErrorCode.AUTH_REQUIRED, message: 'ログインが必要です。' });
        expect(updateUserRoleCore).not.toHaveBeenCalled();
        expect(revalidatePath).not.toHaveBeenCalled();
    });

    it('ログインしたユーザーと入力を core に渡し、ユーザー一覧を再検証する', async () => {
        vi.mocked(updateUserRoleCore).mockResolvedValue(ok());

        const result = await updateUserRole(2, 'moderator');

        expect(updateUserRoleCore).toHaveBeenCalledWith(db, actor, { userId: 2, role: 'moderator' });
        expect(result).toEqual({ success: true, message: '権限を変更しました。' });
        expect(revalidatePath).toHaveBeenCalledTimes(1);
        expect(revalidatePath).toHaveBeenCalledWith('/admin/users');
    });

    it.each([
        ['管理者でない', ActionErrorCode.FORBIDDEN, '管理者権限が必要です。'],
        ['決まった権限以外', ActionErrorCode.VALIDATION_ERROR, '権限の指定が不正です。'],
        ['相手がいない', ActionErrorCode.NOT_FOUND, '対象のユーザーが見つかりません。'],
    ] as const)('core の業務上のエラー（%s）は、そのまま返し、再検証も通知もしない', async (_label, code, message) => {
        vi.mocked(updateUserRoleCore).mockResolvedValue(fail(code, message));

        const result = await updateUserRole(2, 'admin');

        expect(result).toEqual({ success: false, code, message });
        expect(revalidatePath).not.toHaveBeenCalled();
        expect(reportError).not.toHaveBeenCalled();
    });

    it('core が throw したら通知して INTERNAL_SERVER_ERROR（再検証はしない）', async () => {
        const error = new Error('DB down');
        vi.mocked(updateUserRoleCore).mockRejectedValue(error);

        const result = await updateUserRole(2, 'admin');

        expect(result).toEqual({
            success: false,
            code: ActionErrorCode.INTERNAL_SERVER_ERROR,
            message: '権限の変更に失敗しました。',
        });
        expect(reportError).toHaveBeenCalledWith(error, { scope: 'updateUserRole', userId: 2 });
        expect(revalidatePath).not.toHaveBeenCalled();
    });
});

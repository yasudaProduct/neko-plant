import { describe, it, expect, vi, beforeEach } from 'vitest';
import { updateUserRole } from '@/app/admin/actions';
import type { Db } from '@/core/db';
import { findMe } from '@/core/user/find-me';
import { getActor } from '@/lib/core-adapter';
import prisma, { getPrisma } from '@/lib/prisma';
import { revalidatePath } from 'next/cache';

// 管理画面の権限の変更。管理者かどうかは core の findMe で確かめる（中身は src/__test__/core/user/find-me.test.ts）。
// /admin はミドルウェアでも管理者以外を止めているが、Server Action はそれに頼らず自分でも確かめる。
// ここでは、その確かめ方と、確かめに通らないときに DB を書き換えないことを見る

vi.mock('@/lib/prisma', () => {
    const prisma = {
        public_users: {
            update: vi.fn(),
        },
    };
    return { default: prisma, getPrisma: vi.fn() };
});

vi.mock('@/lib/core-adapter', () => ({
    getActor: vi.fn(),
}));

vi.mock('@/core/user/find-me', () => ({
    findMe: vi.fn(),
}));

vi.mock('next/cache', () => ({
    revalidatePath: vi.fn(),
}));

const db = { tag: 'db' } as unknown as Db;
const actor = { authId: 'auth-admin' };

function me(isAdmin: boolean) {
    return { id: 1, authId: actor.authId, aliasId: 'testadmin', isAdmin };
}

describe('updateUserRole', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        vi.mocked(getPrisma).mockReturnValue(db);
    });

    it('未ログインなら例外にし、DB を書き換えない', async () => {
        vi.mocked(getActor).mockResolvedValue(null);

        await expect(updateUserRole(2, 'admin')).rejects.toThrow('認証が必要です');
        expect(findMe).not.toHaveBeenCalled();
        expect(prisma.public_users.update).not.toHaveBeenCalled();
        expect(revalidatePath).not.toHaveBeenCalled();
    });

    it('管理者でなければ例外にし、DB を書き換えない', async () => {
        vi.mocked(getActor).mockResolvedValue(actor);
        vi.mocked(findMe).mockResolvedValue(me(false));

        await expect(updateUserRole(2, 'admin')).rejects.toThrow('管理者権限が必要です');
        expect(findMe).toHaveBeenCalledWith(db, actor);
        expect(prisma.public_users.update).not.toHaveBeenCalled();
        expect(revalidatePath).not.toHaveBeenCalled();
    });

    it('public.users の行が無ければ管理者ではないとして例外にする', async () => {
        vi.mocked(getActor).mockResolvedValue(actor);
        vi.mocked(findMe).mockResolvedValue(null);

        await expect(updateUserRole(2, 'admin')).rejects.toThrow('管理者権限が必要です');
        expect(prisma.public_users.update).not.toHaveBeenCalled();
    });

    it('管理者でも、決まった権限以外は例外にし、DB を書き換えない', async () => {
        vi.mocked(getActor).mockResolvedValue(actor);
        vi.mocked(findMe).mockResolvedValue(me(true));

        await expect(updateUserRole(2, 'owner')).rejects.toThrow('不正なロールです');
        expect(prisma.public_users.update).not.toHaveBeenCalled();
        expect(revalidatePath).not.toHaveBeenCalled();
    });

    it.each(['user', 'moderator', 'admin'])('管理者は権限を %s に変えられる', async (role) => {
        vi.mocked(getActor).mockResolvedValue(actor);
        vi.mocked(findMe).mockResolvedValue(me(true));

        await updateUserRole(2, role);

        expect(findMe).toHaveBeenCalledWith(db, actor);
        expect(prisma.public_users.update).toHaveBeenCalledWith({
            where: { id: 2 },
            data: { role },
        });
        expect(revalidatePath).toHaveBeenCalledWith('/admin/users');
    });
});

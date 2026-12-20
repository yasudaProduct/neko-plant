/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
    getMyPets,
    getPublicUserPets,
    getUserPlantCollection,
    getUserProfile,
    getUserProfileByAuthId,
    getUserStats,
    updateUser,
    updateUserImage,
    updatePet,
} from '@/actions/user-action';
import type { Db } from '@/core/db';
import { listMyPets } from '@/core/pet/list-my-pets';
import { listUserPets } from '@/core/pet/list-user-pets';
import { getMyProfile } from '@/core/user/get-my-profile';
import { getUserProfile as getUserProfileCore } from '@/core/user/get-user-profile';
import { getUserStats as getUserStatsCore } from '@/core/user/get-user-stats';
import { listUserPlantCollection } from '@/core/user/list-user-plant-collection';
import { STORAGE_PATH } from '@/lib/const';
import { getActor } from '@/lib/core-adapter';
import { ActionErrorCode } from '@/types/common';
import { createClient } from '@/lib/supabase/server';
import prisma, { getPrisma } from '@/lib/prisma';
import { SupabaseClient } from '@supabase/supabase-js';

// 読み取りの中身（DB の読み方・本人かの判定）は core のテスト（src/__test__/core/user/・src/__test__/core/pet/）で確かめる。
// ここでは、読み取りについては、ログインしたユーザーと入力を core に渡すことと、画像のパスを公開 URL にすることだけを見る。
// 書き込み（updateUser など）は、まだ Prisma を直接使っているので、Prisma をモックして確かめる（移行計画の 1-2d ② で core に移す）

// Prismaのモック (書き込み用の default export と、core に渡す db を返す getPrisma)
vi.mock('@/lib/prisma', () => {
    const prisma = {
        public_users: {
            findFirst: vi.fn(),
            update: vi.fn(),
        },
        pets: {
            findUnique: vi.fn(),
            update: vi.fn(),
        },
    };
    return { default: prisma, getPrisma: vi.fn() };
});

// getActor だけを差し替える
vi.mock('@/lib/core-adapter', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@/lib/core-adapter')>()),
    getActor: vi.fn(),
}));

vi.mock('@/lib/supabase/server', () => ({
    createClient: vi.fn(),
}));

vi.mock('@/core/user/get-user-profile', () => ({
    getUserProfile: vi.fn(),
}));

vi.mock('@/core/user/get-my-profile', () => ({
    getMyProfile: vi.fn(),
}));

vi.mock('@/core/user/get-user-stats', () => ({
    getUserStats: vi.fn(),
}));

vi.mock('@/core/user/list-user-plant-collection', () => ({
    listUserPlantCollection: vi.fn(),
}));

vi.mock('@/core/pet/list-my-pets', () => ({
    listMyPets: vi.fn(),
}));

vi.mock('@/core/pet/list-user-pets', () => ({
    listUserPets: vi.fn(),
}));

vi.mock('next/cache', () => ({
    revalidatePath: vi.fn(),
}));

/** core に渡す db。中身は core のテストで確かめるので、ここでは getPrisma() の db がそのまま渡ることだけを見る */
const db = {} as Db;
const actor = { authId: 'test-auth-id' };

const mockUser = { id: 'test-auth-id' };
const mockPublicUser = {
    id: 1,
    auth_id: mockUser.id,
    alias_id: 'testuser',
    name: 'テストユーザー',
    image: null,
    role: 'user',
    created_at: new Date(),
};

function mockSupabase(user: { id: string } | null) {
    const client = {
        auth: {
            getUser: vi.fn().mockResolvedValue({ data: { user } }),
        },
    };
    vi.mocked(createClient).mockResolvedValue(client as unknown as SupabaseClient);
}

describe('User Actions', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        vi.mocked(getPrisma).mockReturnValue(db);
        vi.mocked(getActor).mockResolvedValue(actor);
    });

    describe('読み取り', () => {
        /** core が返すプロフィール (画像は Storage の中のパス) */
        const profileData = {
            id: 1,
            aliasId: 'testuser',
            name: 'テストユーザー',
            imagePath: 'test-auth-id/profile_1.jpg',
            bio: '猫と植物が好きです',
            isSelf: true,
        };
        const neko = { id: 1, name: '雑種' };

        describe('getUserProfile', () => {
            it('ログインしたユーザーと aliasId を core に渡し、画像のパスを公開 URL にして返す', async () => {
                vi.mocked(getUserProfileCore).mockResolvedValue(profileData);

                const profile = await getUserProfile('testuser');

                expect(getUserProfileCore).toHaveBeenCalledWith(db, actor, { aliasId: 'testuser' });
                expect(profile).toEqual({
                    id: 1,
                    aliasId: 'testuser',
                    name: 'テストユーザー',
                    imageSrc: STORAGE_PATH.USER_PROFILE + 'test-auth-id/profile_1.jpg',
                    bio: '猫と植物が好きです',
                    isSelf: true,
                });
                expect(profile).not.toHaveProperty('imagePath');
            });

            it('未ログインなら actor を null で渡す。画像のパスが無ければ画像の URL も undefined', async () => {
                vi.mocked(getActor).mockResolvedValue(null);
                vi.mocked(getUserProfileCore).mockResolvedValue({ ...profileData, imagePath: undefined, isSelf: false });

                const profile = await getUserProfile('testuser');

                expect(getUserProfileCore).toHaveBeenCalledWith(db, null, { aliasId: 'testuser' });
                expect(profile?.imageSrc).toBeUndefined();
                expect(profile?.isSelf).toBe(false);
            });

            it('存在しない場合はundefined', async () => {
                vi.mocked(getUserProfileCore).mockResolvedValue(null);

                await expect(getUserProfile('unknown')).resolves.toBeUndefined();
            });
        });

        describe('getUserProfileByAuthId', () => {
            it('ログインしていれば自分のプロフィールを core から読み、画像のパスを公開 URL にして返す', async () => {
                vi.mocked(getMyProfile).mockResolvedValue(profileData);

                const profile = await getUserProfileByAuthId();

                expect(getMyProfile).toHaveBeenCalledWith(db, actor);
                expect(profile).toMatchObject({
                    id: 1,
                    aliasId: 'testuser',
                    imageSrc: STORAGE_PATH.USER_PROFILE + 'test-auth-id/profile_1.jpg',
                    isSelf: true,
                });
            });

            it('未ログインなら core を呼ばずに undefined', async () => {
                vi.mocked(getActor).mockResolvedValue(null);

                await expect(getUserProfileByAuthId()).resolves.toBeUndefined();
                expect(getMyProfile).not.toHaveBeenCalled();
            });

            it('public.users の行が無ければ undefined', async () => {
                vi.mocked(getMyProfile).mockResolvedValue(null);

                await expect(getUserProfileByAuthId()).resolves.toBeUndefined();
            });
        });

        describe('getMyPets', () => {
            it('ログインしたユーザーを core に渡し、性別・誕生日・年齢も含めて返す (写真は公開 URL)', async () => {
                const birthday = new Date('2020-05-01T00:00:00Z');
                vi.mocked(listMyPets).mockResolvedValue([
                    { id: 3, name: 'ミケ', imagePath: 'test-auth-id/pet_a.jpg', neko, sex: 'female', birthday, age: 6 },
                    { id: 4, name: 'クロ', neko },
                ]);

                const pets = await getMyPets();

                expect(listMyPets).toHaveBeenCalledWith(db, actor);
                expect(pets).toEqual([
                    {
                        id: 3,
                        name: 'ミケ',
                        imageSrc: STORAGE_PATH.USER_PET + 'test-auth-id/pet_a.jpg',
                        neko,
                        sex: 'female',
                        birthday,
                        age: 6,
                    },
                    { id: 4, name: 'クロ', imageSrc: undefined, neko, sex: undefined, birthday: undefined, age: undefined },
                ]);
            });

            it('未ログインなら core を呼ばずに空', async () => {
                vi.mocked(getActor).mockResolvedValue(null);

                await expect(getMyPets()).resolves.toEqual([]);
                expect(listMyPets).not.toHaveBeenCalled();
            });
        });

        describe('getPublicUserPets', () => {
            it('ユーザーの ID を core に渡し、名前・写真・猫種だけを返す (写真は公開 URL)', async () => {
                vi.mocked(listUserPets).mockResolvedValue([
                    { id: 3, name: 'ミケ', imagePath: 'test-auth-id/pet_a.jpg', neko },
                ]);

                const pets = await getPublicUserPets(1);

                expect(listUserPets).toHaveBeenCalledWith(db, { userId: 1 });
                expect(pets).toEqual([
                    { id: 3, name: 'ミケ', imageSrc: STORAGE_PATH.USER_PET + 'test-auth-id/pet_a.jpg', neko },
                ]);
                // 性別・誕生日・年齢は、値が無くてもキーごと入れない (ブラウザに送らない)
                expect(Object.keys(pets![0]).sort()).toEqual(['id', 'imageSrc', 'name', 'neko']);
            });

            it('猫がいなければ undefined', async () => {
                vi.mocked(listUserPets).mockResolvedValue([]);

                await expect(getPublicUserPets(1)).resolves.toBeUndefined();
            });
        });

        describe('getUserPlantCollection', () => {
            it('ユーザーの ID を core に渡し、写真のパスを公開 URL にして返す', async () => {
                const latestPostAt = new Date('2026-07-01');
                vi.mocked(listUserPlantCollection).mockResolvedValue([
                    { plantId: 5, plantName: 'パキラ', mainImagePath: 'auth/1/1_a.png', postCount: 3, catCount: 2, latestPostAt },
                    { plantId: 8, plantName: 'モンステラ', postCount: 1, catCount: 0, latestPostAt },
                ]);

                const collection = await getUserPlantCollection(1);

                expect(listUserPlantCollection).toHaveBeenCalledWith(db, { userId: 1 });
                expect(collection).toEqual([
                    { plantId: 5, plantName: 'パキラ', mainImageUrl: STORAGE_PATH.POST + 'auth/1/1_a.png', postCount: 3, catCount: 2, latestPostAt },
                    { plantId: 8, plantName: 'モンステラ', mainImageUrl: undefined, postCount: 1, catCount: 0, latestPostAt },
                ]);
            });

            it('投稿がない場合は空配列', async () => {
                vi.mocked(listUserPlantCollection).mockResolvedValue([]);

                await expect(getUserPlantCollection(1)).resolves.toEqual([]);
            });
        });

        describe('getUserStats', () => {
            it('ユーザーの ID を core に渡し、集計をそのまま返す', async () => {
                vi.mocked(getUserStatsCore).mockResolvedValue({ postCount: 4, petCount: 2, plantCount: 3 });

                await expect(getUserStats(1)).resolves.toEqual({ postCount: 4, petCount: 2, plantCount: 3 });
                expect(getUserStatsCore).toHaveBeenCalledWith(db, { userId: 1 });
            });
        });
    });

    describe('updateUser', () => {
        it('名前が21文字以上の場合はエラー', async () => {
            mockSupabase(mockUser);
            vi.mocked(prisma.public_users.findFirst).mockResolvedValue(mockPublicUser as any);

            await expect(updateUser('あ'.repeat(21), 'testuser')).rejects.toThrow();
        });

        it('aliasIdが英字以外を含む場合はエラー', async () => {
            mockSupabase(mockUser);
            vi.mocked(prisma.public_users.findFirst).mockResolvedValue(mockPublicUser as any);

            await expect(updateUser('テスト', 'test123')).rejects.toThrow();
        });

        it('別ユーザーが使用中のaliasIdはエラー', async () => {
            mockSupabase(mockUser);
            vi.mocked(prisma.public_users.findFirst)
                .mockResolvedValueOnce(mockPublicUser as any) // 自分の取得
                .mockResolvedValueOnce({ id: 2 } as any);     // 重複チェック: 他人がヒット

            await expect(updateUser('テスト', 'takenalias')).rejects.toThrow('既に使用されています');
            expect(prisma.public_users.update).not.toHaveBeenCalled();
        });

        it('予約語のaliasIdはエラー', async () => {
            mockSupabase(mockUser);
            vi.mocked(prisma.public_users.findFirst).mockResolvedValue(mockPublicUser as any);

            await expect(updateUser('テスト', 'admin')).rejects.toThrow('使用できません');
            expect(prisma.public_users.update).not.toHaveBeenCalled();
        });

        it('正常系: ユーザー情報を更新する', async () => {
            mockSupabase(mockUser);
            vi.mocked(prisma.public_users.findFirst)
                .mockResolvedValueOnce(mockPublicUser as any) // 自分の取得
                .mockResolvedValueOnce(null);                 // 重複チェック: 空き

            await updateUser('新しい名前', 'newalias');

            expect(prisma.public_users.update).toHaveBeenCalledWith({
                where: { id: 1 },
                data: { name: '新しい名前', alias_id: 'newalias' },
            });
        });

        it('自己紹介が301文字以上の場合はエラー', async () => {
            mockSupabase(mockUser);
            vi.mocked(prisma.public_users.findFirst).mockResolvedValue(mockPublicUser as any);

            await expect(updateUser('テスト', 'testuser', 'あ'.repeat(301))).rejects.toThrow(
                '自己紹介は300文字以内で入力してください'
            );
            expect(prisma.public_users.update).not.toHaveBeenCalled();
        });

        it('正常系: 自己紹介つきで更新する', async () => {
            mockSupabase(mockUser);
            vi.mocked(prisma.public_users.findFirst)
                .mockResolvedValueOnce(mockPublicUser as any)
                .mockResolvedValueOnce(null);

            await updateUser('新しい名前', 'newalias', 'こんにちは');

            expect(prisma.public_users.update).toHaveBeenCalledWith({
                where: { id: 1 },
                data: { name: '新しい名前', alias_id: 'newalias', bio: 'こんにちは' },
            });
        });

        it('自己紹介が空白のみの場合はnullとして保存する', async () => {
            mockSupabase(mockUser);
            vi.mocked(prisma.public_users.findFirst)
                .mockResolvedValueOnce(mockPublicUser as any)
                .mockResolvedValueOnce(null);

            await updateUser('新しい名前', 'newalias', '   ');

            expect(prisma.public_users.update).toHaveBeenCalledWith({
                where: { id: 1 },
                data: { name: '新しい名前', alias_id: 'newalias', bio: null },
            });
        });
    });

    describe('updateUserImage', () => {
        it('他人のフォルダのパスはエラー', async () => {
            mockSupabase(mockUser);
            vi.mocked(prisma.public_users.findFirst).mockResolvedValue(mockPublicUser as any);

            await expect(updateUserImage('other-auth-id/profile_x.jpg')).rejects.toThrow('画像の指定が不正です');
            expect(prisma.public_users.update).not.toHaveBeenCalled();
        });

        it('パストラバーサルを含むパスはエラー', async () => {
            mockSupabase(mockUser);
            vi.mocked(prisma.public_users.findFirst).mockResolvedValue(mockPublicUser as any);

            await expect(updateUserImage(`${mockUser.id}/../other/profile_x.jpg`)).rejects.toThrow('画像の指定が不正です');
        });

        it('正常系: 自分のフォルダのパスでプロフィール画像を更新する', async () => {
            mockSupabase(mockUser);
            vi.mocked(prisma.public_users.findFirst).mockResolvedValue(mockPublicUser as any);

            const imagePath = `${mockUser.id}/profile_20260712.jpg`;
            await updateUserImage(imagePath);

            expect(prisma.public_users.update).toHaveBeenCalledWith({
                where: { id: 1 },
                data: { image: imagePath },
            });
        });
    });

    describe('updatePet', () => {
        it('他人のフォルダのパスはVALIDATION_ERROR', async () => {
            mockSupabase(mockUser);
            vi.mocked(prisma.public_users.findFirst).mockResolvedValue(mockPublicUser as any);

            const result = await updatePet(3, 'ミケ', 1, 'other-auth-id/pet_x.jpg');

            expect(result.success).toBe(false);
            if (!result.success) expect(result.code).toBe(ActionErrorCode.VALIDATION_ERROR);
            expect(prisma.pets.update).not.toHaveBeenCalled();
        });

        it('正常系: 画像パスありで飼い猫を更新する', async () => {
            mockSupabase(mockUser);
            vi.mocked(prisma.public_users.findFirst).mockResolvedValue(mockPublicUser as any);
            vi.mocked(prisma.pets.findUnique).mockResolvedValue({ id: 3, user_id: 1 } as any);

            const imagePath = `${mockUser.id}/pet_uuid.jpg`;
            const result = await updatePet(3, 'ミケ', 1, imagePath);

            expect(result.success).toBe(true);
            expect(prisma.pets.update).toHaveBeenCalledWith(
                expect.objectContaining({
                    where: { id: 3, user_id: 1 },
                    data: expect.objectContaining({ image: imagePath }),
                }),
            );
        });

        it('正常系: 画像パスなしなら画像は更新しない', async () => {
            mockSupabase(mockUser);
            vi.mocked(prisma.public_users.findFirst).mockResolvedValue(mockPublicUser as any);
            vi.mocked(prisma.pets.findUnique).mockResolvedValue({ id: 3, user_id: 1 } as any);

            const result = await updatePet(3, 'ミケ', 1);

            expect(result.success).toBe(true);
            const updateArg = vi.mocked(prisma.pets.update).mock.calls[0][0];
            expect(updateArg.data).not.toHaveProperty('image');
        });
    });
});

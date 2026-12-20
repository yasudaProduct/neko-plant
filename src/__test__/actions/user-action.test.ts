import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
    addPet,
    deletePet,
    getMyPets,
    getPublicUserPets,
    getUserPlantCollection,
    getUserProfile,
    getUserProfileByAuthId,
    getUserStats,
    updatePet,
    updateUser,
    updateUserImage,
} from '@/actions/user-action';
import type { Db } from '@/core/db';
import { addPet as addPetCore } from '@/core/pet/add-pet';
import { deletePet as deletePetCore } from '@/core/pet/delete-pet';
import { listMyPets } from '@/core/pet/list-my-pets';
import { listUserPets } from '@/core/pet/list-user-pets';
import { updatePet as updatePetCore } from '@/core/pet/update-pet';
import { fail, ok } from '@/core/result';
import { getMyProfile } from '@/core/user/get-my-profile';
import { getUserProfile as getUserProfileCore } from '@/core/user/get-user-profile';
import { getUserStats as getUserStatsCore } from '@/core/user/get-user-stats';
import { listUserPlantCollection } from '@/core/user/list-user-plant-collection';
import { updateProfile } from '@/core/user/update-profile';
import { updateProfileImage } from '@/core/user/update-profile-image';
import { STORAGE_PATH } from '@/lib/const';
import { getActor } from '@/lib/core-adapter';
import { getPrisma } from '@/lib/prisma';
import { reportError } from '@/lib/report-error';
import { revalidatePath } from 'next/cache';
import { ActionErrorCode } from '@/types/common';
import { SexType } from '@/types/neko';

// 中身（入力の検証・認可・DB の読み書き）は core のテスト（src/__test__/core/user/・src/__test__/core/pet/）で確かめる。
// ここでは、ログインしたユーザーと入力を core に渡すことと、core の結果の変換だけを見る。
// 変換は、読み取りなら画像のパスを公開 URL にすること、書き込みならページの再検証とエラーの通知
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

vi.mock('@/core/user/update-profile', () => ({
    updateProfile: vi.fn(),
}));

vi.mock('@/core/user/update-profile-image', () => ({
    updateProfileImage: vi.fn(),
}));

vi.mock('@/core/pet/list-my-pets', () => ({
    listMyPets: vi.fn(),
}));

vi.mock('@/core/pet/list-user-pets', () => ({
    listUserPets: vi.fn(),
}));

vi.mock('@/core/pet/add-pet', () => ({
    addPet: vi.fn(),
}));

vi.mock('@/core/pet/update-pet', () => ({
    updatePet: vi.fn(),
}));

vi.mock('@/core/pet/delete-pet', () => ({
    deletePet: vi.fn(),
}));

vi.mock('next/cache', () => ({
    revalidatePath: vi.fn(),
}));

vi.mock('@/lib/report-error', () => ({
    reportError: vi.fn(),
}));

/** core に渡す db。中身は core のテストで確かめるので、ここでは getPrisma() の db がそのまま渡ることだけを見る */
const db = {} as Db;
const actor = { authId: 'test-auth-id' };

const loginRequired = { success: false, code: ActionErrorCode.AUTH_REQUIRED, message: 'ログインが必要です。' };

/** 再検証したページのパス（呼んだ順） */
function revalidatedPaths() {
    return vi.mocked(revalidatePath).mock.calls.map(([path]) => path);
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
        it('未ログインの場合は core を呼ばずに AUTH_REQUIRED', async () => {
            vi.mocked(getActor).mockResolvedValue(null);

            await expect(updateUser('新しい名前', 'newalias')).resolves.toEqual(loginRequired);
            expect(updateProfile).not.toHaveBeenCalled();
        });

        it('ログインしたユーザーと入力を core に渡し、設定と新しいユーザーIDの公開プロフィールを再検証する', async () => {
            vi.mocked(updateProfile).mockResolvedValue(ok({ aliasId: 'newalias' }));

            const result = await updateUser('新しい名前', 'newalias', 'こんにちは');

            expect(updateProfile).toHaveBeenCalledWith(db, actor, { name: '新しい名前', aliasId: 'newalias', bio: 'こんにちは' });
            expect(result).toEqual({ success: true, message: 'プロフィールを更新しました。' });
            expect(revalidatedPaths()).toEqual(['/settings/profile', '/newalias']);
        });

        it('core の業務上のエラー（使用中のユーザーIDなど）は、コードとメッセージをそのまま返し、再検証も通知もしない', async () => {
            vi.mocked(updateProfile).mockResolvedValue(fail(ActionErrorCode.ALREADY_EXISTS, 'このユーザーIDは既に使用されています。'));

            const result = await updateUser('新しい名前', 'sakura');

            expect(result).toEqual({ success: false, code: ActionErrorCode.ALREADY_EXISTS, message: 'このユーザーIDは既に使用されています。' });
            expect(revalidatePath).not.toHaveBeenCalled();
            expect(reportError).not.toHaveBeenCalled();
        });

        it('core が throw したら通知して INTERNAL_SERVER_ERROR', async () => {
            const error = new Error('DB down');
            vi.mocked(updateProfile).mockRejectedValue(error);

            const result = await updateUser('新しい名前', 'newalias');

            expect(result).toEqual({ success: false, code: ActionErrorCode.INTERNAL_SERVER_ERROR, message: 'プロフィールの更新に失敗しました。' });
            expect(reportError).toHaveBeenCalledWith(error, { scope: 'updateUser' });
        });
    });

    describe('updateUserImage', () => {
        const imagePath = 'test-auth-id/profile_20260712.jpg';

        it('未ログインの場合は core を呼ばずに AUTH_REQUIRED', async () => {
            vi.mocked(getActor).mockResolvedValue(null);

            await expect(updateUserImage(imagePath)).resolves.toEqual(loginRequired);
            expect(updateProfileImage).not.toHaveBeenCalled();
        });

        it('ログインしたユーザーと画像のパスを core に渡し、設定のページを再検証する', async () => {
            vi.mocked(updateProfileImage).mockResolvedValue(ok());

            const result = await updateUserImage(imagePath);

            expect(updateProfileImage).toHaveBeenCalledWith(db, actor, { imagePath });
            expect(result).toEqual({ success: true, message: 'プロフィール画像を変更しました。' });
            expect(revalidatedPaths()).toEqual(['/settings/profile']);
        });

        it('core の業務上のエラー（他人のフォルダの画像など）は、そのまま返し、再検証も通知もしない', async () => {
            vi.mocked(updateProfileImage).mockResolvedValue(fail(ActionErrorCode.VALIDATION_ERROR, '画像の指定が不正です。'));

            const result = await updateUserImage('other-auth-id/profile_x.jpg');

            expect(result).toEqual({ success: false, code: ActionErrorCode.VALIDATION_ERROR, message: '画像の指定が不正です。' });
            expect(revalidatePath).not.toHaveBeenCalled();
            expect(reportError).not.toHaveBeenCalled();
        });

        it('core が throw したら通知して INTERNAL_SERVER_ERROR', async () => {
            const error = new Error('DB down');
            vi.mocked(updateProfileImage).mockRejectedValue(error);

            const result = await updateUserImage(imagePath);

            expect(result).toEqual({ success: false, code: ActionErrorCode.INTERNAL_SERVER_ERROR, message: 'プロフィール画像の変更に失敗しました。' });
            expect(reportError).toHaveBeenCalledWith(error, { scope: 'updateUserImage' });
        });
    });

    describe('addPet', () => {
        it('未ログインの場合は core を呼ばずに AUTH_REQUIRED', async () => {
            vi.mocked(getActor).mockResolvedValue(null);

            await expect(addPet('ミケ', 1)).resolves.toEqual(loginRequired);
            expect(addPetCore).not.toHaveBeenCalled();
        });

        it('ログインしたユーザーと入力を core に渡し、猫の ID を返して、飼い主の公開プロフィールを再検証する', async () => {
            vi.mocked(addPetCore).mockResolvedValue(ok({ petId: 3, aliasId: 'testuser' }));

            const result = await addPet('ミケ', 1, 'test-auth-id/pet_a.jpg', SexType.FEMALE, '2020/05/01', 6);

            expect(addPetCore).toHaveBeenCalledWith(db, actor, {
                name: 'ミケ',
                speciesId: 1,
                imagePath: 'test-auth-id/pet_a.jpg',
                sex: 'female',
                birthday: '2020/05/01',
                age: 6,
            });
            expect(result).toEqual({ success: true, data: { petId: 3 } });
            expect(revalidatedPaths()).toEqual(['/testuser']);
        });

        it('core の業務上のエラー（無い猫種など）は、そのまま返し、再検証も通知もしない', async () => {
            vi.mocked(addPetCore).mockResolvedValue(fail(ActionErrorCode.NOT_FOUND, '猫種が見つかりません。'));

            const result = await addPet('ミケ', 999);

            expect(result).toEqual({ success: false, code: ActionErrorCode.NOT_FOUND, message: '猫種が見つかりません。' });
            expect(revalidatePath).not.toHaveBeenCalled();
            expect(reportError).not.toHaveBeenCalled();
        });

        it('core が throw したら通知して INTERNAL_SERVER_ERROR', async () => {
            const error = new Error('DB down');
            vi.mocked(addPetCore).mockRejectedValue(error);

            const result = await addPet('ミケ', 1);

            expect(result).toEqual({ success: false, code: ActionErrorCode.INTERNAL_SERVER_ERROR, message: '猫の追加に失敗しました。' });
            expect(reportError).toHaveBeenCalledWith(error, { scope: 'addPet' });
        });
    });

    describe('updatePet', () => {
        it('未ログインの場合は core を呼ばずに AUTH_REQUIRED', async () => {
            vi.mocked(getActor).mockResolvedValue(null);

            await expect(updatePet(3, 'ミケ', 1)).resolves.toEqual(loginRequired);
            expect(updatePetCore).not.toHaveBeenCalled();
        });

        it('ログインしたユーザーと入力を core に渡し、飼い主の公開プロフィールを再検証する', async () => {
            vi.mocked(updatePetCore).mockResolvedValue(ok({ aliasId: 'testuser' }));

            const result = await updatePet(3, 'ミケ', 2, 'test-auth-id/pet_b.jpg', SexType.MALE, '2021-01-02', 5);

            expect(updatePetCore).toHaveBeenCalledWith(db, actor, {
                petId: 3,
                name: 'ミケ',
                speciesId: 2,
                imagePath: 'test-auth-id/pet_b.jpg',
                sex: 'male',
                birthday: '2021-01-02',
                age: 5,
            });
            expect(result).toEqual({ success: true, message: '飼い猫を更新しました。' });
            expect(revalidatedPaths()).toEqual(['/testuser']);
        });

        it('core の業務上のエラー（他人の猫など）は、そのまま返し、再検証も通知もしない', async () => {
            vi.mocked(updatePetCore).mockResolvedValue(fail(ActionErrorCode.NOT_FOUND, '飼い猫が見つかりません。'));

            const result = await updatePet(4, 'ミケ', 1);

            expect(result).toEqual({ success: false, code: ActionErrorCode.NOT_FOUND, message: '飼い猫が見つかりません。' });
            expect(revalidatePath).not.toHaveBeenCalled();
            expect(reportError).not.toHaveBeenCalled();
        });

        it('core が throw したら通知して INTERNAL_SERVER_ERROR', async () => {
            const error = new Error('DB down');
            vi.mocked(updatePetCore).mockRejectedValue(error);

            const result = await updatePet(3, 'ミケ', 1);

            expect(result).toEqual({ success: false, code: ActionErrorCode.INTERNAL_SERVER_ERROR, message: '飼い猫を更新できませんでした。' });
            expect(reportError).toHaveBeenCalledWith(error, { scope: 'updatePet', petId: 3 });
        });
    });

    describe('deletePet', () => {
        it('未ログインの場合は core を呼ばずに AUTH_REQUIRED', async () => {
            vi.mocked(getActor).mockResolvedValue(null);

            await expect(deletePet(3)).resolves.toEqual(loginRequired);
            expect(deletePetCore).not.toHaveBeenCalled();
        });

        it('ログインしたユーザーと猫の ID を core に渡し、飼い主の公開プロフィールを再検証する', async () => {
            vi.mocked(deletePetCore).mockResolvedValue(ok({ aliasId: 'testuser' }));

            const result = await deletePet(3);

            expect(deletePetCore).toHaveBeenCalledWith(db, actor, { petId: 3 });
            expect(result).toEqual({ success: true, message: '飼い猫を削除しました。' });
            expect(revalidatedPaths()).toEqual(['/testuser']);
        });

        it('core の業務上のエラー（別のタブで消した猫など）は、そのまま返し、再検証も通知もしない', async () => {
            vi.mocked(deletePetCore).mockResolvedValue(fail(ActionErrorCode.NOT_FOUND, '飼い猫が見つかりません。'));

            const result = await deletePet(3);

            expect(result).toEqual({ success: false, code: ActionErrorCode.NOT_FOUND, message: '飼い猫が見つかりません。' });
            expect(revalidatePath).not.toHaveBeenCalled();
            expect(reportError).not.toHaveBeenCalled();
        });

        it('core が throw したら通知して INTERNAL_SERVER_ERROR', async () => {
            const error = new Error('DB down');
            vi.mocked(deletePetCore).mockRejectedValue(error);

            const result = await deletePet(3);

            expect(result).toEqual({ success: false, code: ActionErrorCode.INTERNAL_SERVER_ERROR, message: '飼い猫を削除できませんでした。' });
            expect(reportError).toHaveBeenCalledWith(error, { scope: 'deletePet', petId: 3 });
        });
    });
});

import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
    addPlant,
    deletePlant,
    getPlant,
    getPlants,
    searchPlantName,
    searchPlants,
    updatePlant,
} from '@/actions/plant-action';
import type { Db } from '@/core/db';
import { addPlant as addPlantCore } from '@/core/plant/add-plant';
import { deletePlant as deletePlantCore } from '@/core/plant/delete-plant';
import { getPlant as getPlantCore } from '@/core/plant/get-plant';
import { listPlants } from '@/core/plant/list-plants';
import { searchPlantNames } from '@/core/plant/search-plant-names';
import type { PlantData } from '@/core/plant/types';
import { updatePlant as updatePlantCore } from '@/core/plant/update-plant';
import { ErrorCode, fail, ok } from '@/core/result';
import { STORAGE_PATH } from '@/lib/const';
import { getActor } from '@/lib/core-adapter';
import { getPrisma } from '@/lib/prisma';
import { reportError } from '@/lib/report-error';
import { ActionErrorCode } from '@/types/common';

// 植物の中身（入力の検証・認可・DB の読み書き）は core のテスト（src/__test__/core/plant/）で確かめる。
// ここでは、ログインしたユーザーと入力を core に渡すことと、core の結果の変換だけを見る。
// 変換は、読み取りなら写真のパスを公開 URL にすること、書き込みなら ActionResult にすることとエラーの通知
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

vi.mock('@/core/plant/list-plants', () => ({
    listPlants: vi.fn(),
}));

vi.mock('@/core/plant/get-plant', () => ({
    getPlant: vi.fn(),
}));

vi.mock('@/core/plant/search-plant-names', () => ({
    searchPlantNames: vi.fn(),
}));

vi.mock('@/core/plant/add-plant', () => ({
    addPlant: vi.fn(),
}));

vi.mock('@/core/plant/update-plant', () => ({
    updatePlant: vi.fn(),
}));

vi.mock('@/core/plant/delete-plant', () => ({
    deletePlant: vi.fn(),
}));

vi.mock('@/lib/report-error', () => ({
    reportError: vi.fn(),
}));

/** core に渡す db。中身は core のテストで確かめるので、ここでは getPrisma() の db がそのまま渡ることだけを見る */
const db = {} as Db;
const actor = { authId: 'test-auth-id' };

/** core が返す植物 (写真は Storage の中のパス) */
const plantData: PlantData = {
    id: 5,
    name: 'パキラ',
    scientificName: 'Pachira glabra',
    family: 'アオイ科',
    mainImagePath: 'auth-1/10/1_a.jpg',
    postCount: 3,
    catCount: 2,
};

describe('Plant Actions', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        vi.mocked(getPrisma).mockReturnValue(db);
        vi.mocked(getActor).mockResolvedValue(actor);
    });

    describe('読み取り', () => {
        it('searchPlants: 条件を core に渡し、写真のパスを公開 URL に、分類を今までの名前にして返す', async () => {
            vi.mocked(listPlants).mockResolvedValue({
                plants: [plantData, { id: 6, name: 'モンステラ', postCount: 0, catCount: 0 }],
                totalCount: 2,
            });

            const result = await searchPlants('パキ', 'posts', 2, 18, 'proven');

            expect(listPlants).toHaveBeenCalledWith(db, {
                query: 'パキ', sortBy: 'posts', filter: 'proven', page: 2, pageSize: 18,
            });
            expect(result).toEqual({
                plants: [
                    {
                        id: 5,
                        name: 'パキラ',
                        mainImageUrl: STORAGE_PATH.POST + 'auth-1/10/1_a.jpg',
                        scientific_name: 'Pachira glabra',
                        family: 'アオイ科',
                        postCount: 3,
                        catCount: 2,
                    },
                    // 投稿のない植物は写真なし
                    { id: 6, name: 'モンステラ', postCount: 0, catCount: 0 },
                ],
                totalCount: 2,
            });
            expect(result.plants[0].mainImageUrl).toContain('/storage/v1/object/public/posts/auth-1/10/1_a.jpg');
            expect(result.plants[1].mainImageUrl).toBeUndefined();
        });

        it('getPlants: 検索語なしで並べる (既定は共存実績の順・1ページ目・9件・全て)', async () => {
            vi.mocked(listPlants).mockResolvedValue({ plants: [], totalCount: 0 });

            await getPlants();
            await getPlants('cats', 1, 5, 'proven');

            expect(listPlants).toHaveBeenNthCalledWith(1, db, { query: '', sortBy: 'cats', filter: 'all', page: 1, pageSize: 9 });
            expect(listPlants).toHaveBeenNthCalledWith(2, db, { query: '', sortBy: 'cats', filter: 'proven', page: 1, pageSize: 5 });
        });

        it('getPlant: 植物を画面に渡す形にして返す。無ければ undefined', async () => {
            vi.mocked(getPlantCore).mockResolvedValueOnce(plantData).mockResolvedValueOnce(null);

            const plant = await getPlant(5);
            const missing = await getPlant(999);

            expect(getPlantCore).toHaveBeenNthCalledWith(1, db, { plantId: 5 });
            expect(plant?.mainImageUrl).toBe(STORAGE_PATH.POST + 'auth-1/10/1_a.jpg');
            expect(plant?.scientific_name).toBe('Pachira glabra');
            expect(missing).toBeUndefined();
        });

        it('searchPlantName: 語を core に渡し、結果をそのまま返す', async () => {
            vi.mocked(searchPlantNames).mockResolvedValue([{ id: 1, name: 'パキラ' }]);

            const result = await searchPlantName('パキ');

            expect(searchPlantNames).toHaveBeenCalledWith(db, { query: 'パキ' });
            expect(result).toEqual([{ id: 1, name: 'パキラ' }]);
        });
    });

    describe('addPlant', () => {
        it('ログインしていなければ AUTH_REQUIRED (core を呼ばない)', async () => {
            vi.mocked(getActor).mockResolvedValue(null);

            const result = await addPlant('パキラ');

            expect(result).toEqual({ success: false, code: ActionErrorCode.AUTH_REQUIRED });
            expect(addPlantCore).not.toHaveBeenCalled();
        });

        it('ログインしたユーザーと名前を core に渡し、作った植物の ID を返す', async () => {
            vi.mocked(addPlantCore).mockResolvedValue(ok({ plantId: 7 }));

            const result = await addPlant('新しい植物');

            expect(addPlantCore).toHaveBeenCalledWith(db, actor, { name: '新しい植物' });
            expect(result).toEqual({ success: true, data: { plantId: 7 } });
        });

        it('名前が重なれば、core のエラーと既にある植物の ID をそのまま返す', async () => {
            vi.mocked(addPlantCore).mockResolvedValue(
                fail(ErrorCode.ALREADY_EXISTS, '植物名が重複しています。', { plantId: 5 }),
            );

            const result = await addPlant('パキラ');

            expect(result).toEqual({
                success: false,
                code: ActionErrorCode.ALREADY_EXISTS,
                message: '植物名が重複しています。',
                data: { plantId: 5 },
            });
        });

        it('想定外の例外は通知して INTERNAL_SERVER_ERROR', async () => {
            const error = new Error('DB に繋がらない');
            vi.mocked(addPlantCore).mockRejectedValue(error);

            const result = await addPlant('パキラ');

            expect(result).toEqual({
                success: false,
                code: ActionErrorCode.INTERNAL_SERVER_ERROR,
                message: '植物の追加に失敗しました。',
            });
            expect(reportError).toHaveBeenCalledWith(error, { scope: 'addPlant' });
        });
    });

    describe('updatePlant', () => {
        it('画面の形 (scientific_name など) を core の形にして渡し、植物の ID を返す', async () => {
            vi.mocked(updatePlantCore).mockResolvedValue(ok({ plantId: 1 }));

            const result = await updatePlant(1, { name: 'パキラ', scientific_name: 'Pachira glabra', family: 'アオイ科' });

            expect(updatePlantCore).toHaveBeenCalledWith(db, actor, {
                plantId: 1,
                name: 'パキラ',
                scientificName: 'Pachira glabra',
                family: 'アオイ科',
                genus: undefined,
                species: undefined,
            });
            expect(result).toEqual({ success: true, data: { plantId: 1 } });
        });

        it('core のエラー (管理者でないなど) をそのまま返す', async () => {
            vi.mocked(updatePlantCore).mockResolvedValue(
                fail(ErrorCode.FORBIDDEN, '植物の編集には管理者権限が必要です。'),
            );

            const result = await updatePlant(1, { name: 'パキラ' });

            expect(result).toEqual({
                success: false,
                code: ActionErrorCode.FORBIDDEN,
                message: '植物の編集には管理者権限が必要です。',
            });
        });

        it('植物の値が無い呼び出し (画面からは送られない) でも例外にせず、検証を core に任せる', async () => {
            vi.mocked(updatePlantCore).mockResolvedValue(
                fail(ErrorCode.VALIDATION_ERROR, '入力内容を確認してください。'),
            );

            const result = await updatePlant(1, null as never);

            expect(updatePlantCore).toHaveBeenCalledWith(db, actor, expect.objectContaining({ plantId: 1, name: undefined }));
            expect(result).toMatchObject({ success: false, code: ActionErrorCode.VALIDATION_ERROR });
            expect(reportError).not.toHaveBeenCalled();
        });

        it('ログインしていなければ AUTH_REQUIRED (core を呼ばない)', async () => {
            vi.mocked(getActor).mockResolvedValue(null);

            const result = await updatePlant(1, { name: 'パキラ' });

            expect(result).toEqual({ success: false, code: ActionErrorCode.AUTH_REQUIRED });
            expect(updatePlantCore).not.toHaveBeenCalled();
        });

        it('想定外の例外は通知して INTERNAL_SERVER_ERROR', async () => {
            const error = new Error('DB に繋がらない');
            vi.mocked(updatePlantCore).mockRejectedValue(error);

            const result = await updatePlant(1, { name: 'パキラ' });

            expect(result).toEqual({
                success: false,
                code: ActionErrorCode.INTERNAL_SERVER_ERROR,
                message: '植物の更新に失敗しました。',
            });
            expect(reportError).toHaveBeenCalledWith(error, { scope: 'updatePlant', plantId: 1 });
        });
    });

    describe('deletePlant', () => {
        it('ログインしたユーザーと植物の ID を core に渡し、消したことを返す', async () => {
            vi.mocked(deletePlantCore).mockResolvedValue(ok());

            const result = await deletePlant(1);

            expect(deletePlantCore).toHaveBeenCalledWith(db, actor, { plantId: 1 });
            expect(result).toEqual({ success: true, title: '削除しました。' });
        });

        it('core のエラー (植物が無いなど) をそのまま返す', async () => {
            vi.mocked(deletePlantCore).mockResolvedValue(fail(ErrorCode.NOT_FOUND, '植物が見つかりません。'));

            const result = await deletePlant(999);

            expect(result).toEqual({ success: false, code: ActionErrorCode.NOT_FOUND, message: '植物が見つかりません。' });
            expect(reportError).not.toHaveBeenCalled();
        });

        it('ログインしていなければ AUTH_REQUIRED (core を呼ばない)', async () => {
            vi.mocked(getActor).mockResolvedValue(null);

            const result = await deletePlant(1);

            expect(result).toEqual({ success: false, code: ActionErrorCode.AUTH_REQUIRED });
            expect(deletePlantCore).not.toHaveBeenCalled();
        });

        it('想定外の例外は通知して INTERNAL_SERVER_ERROR', async () => {
            const error = new Error('DB に繋がらない');
            vi.mocked(deletePlantCore).mockRejectedValue(error);

            const result = await deletePlant(1);

            expect(result).toEqual({
                success: false,
                code: ActionErrorCode.INTERNAL_SERVER_ERROR,
                message: '植物の削除に失敗しました。',
            });
            expect(reportError).toHaveBeenCalledWith(error, { scope: 'deletePlant', plantId: 1 });
        });
    });
});

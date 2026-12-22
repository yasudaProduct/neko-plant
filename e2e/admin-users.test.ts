import { test, expect } from '@playwright/test';
import dotenv from 'dotenv';
dotenv.config({ path: '.env.local' });
import { getPrisma } from '../src/lib/prisma';

// テストの前提（さくらの権限）を、アプリと同じ経路（src/lib/prisma.ts）で DB に入れる
const prisma = getPrisma();

/**
 * 管理画面のユーザー一覧での権限の変更。
 * シードの sakura（一般ユーザー）をモデレーターに変え、再読み込みしても残ることを確かめてから、一般ユーザーに戻す。
 * 途中で落ちるとモデレーターのまま残るので、始める前に一般ユーザーに戻す（リトライでも同じ状態から始まる）。
 * モデレーターには特別な権限が無いので、残ってもほかのテストには影響しない
 */
test.describe('ユーザーの権限の変更 @admin', () => {
  test.beforeEach(async () => {
    await prisma.public_users.updateMany({ where: { alias_id: 'sakura' }, data: { role: 'user' } });
  });

  test('管理者はユーザーの権限を変えられ、再読み込みしても残る', async ({ page }) => {
    await page.goto('/admin/users');

    const row = page.locator('li').filter({ hasText: '@sakura' });
    const roleSelect = row.getByRole('combobox');
    await expect(roleSelect).toHaveText('一般ユーザー');

    // モデレーターに変える。保存が終わるまで選択は変わらない（失敗したら元の権限のまま）
    await roleSelect.click();
    await page.getByRole('option', { name: 'モデレーター' }).click();
    await expect(roleSelect).toHaveText('モデレーター');
    await expect(roleSelect).toBeEnabled();

    await page.reload();
    await expect(roleSelect).toHaveText('モデレーター');

    // 一般ユーザーに戻す
    await roleSelect.click();
    await page.getByRole('option', { name: '一般ユーザー' }).click();
    await expect(roleSelect).toHaveText('一般ユーザー');
    await expect(roleSelect).toBeEnabled();

    await page.reload();
    await expect(roleSelect).toHaveText('一般ユーザー');
  });
});

import { test as setup, expect, type BrowserContext } from '@playwright/test';
import { createServerClient, type CookieOptions } from '@supabase/ssr';
import dotenv from 'dotenv';
dotenv.config({ path: '.env.local' });

/**
 * ログインの準備（E2E_TARGET=workers のとき。→ doc/02-development/testing.md）。
 *
 * auth.setup.ts は開発用のログイン画面（/signin/dev）でログインするが、その画面は開発環境でしかログインできず、
 * 本番と同じ Workers 向けのビルドでは使えない。そこで、テストを流す側から Supabase の API（メールとパスワード）で
 * ログインし、できた Cookie をブラウザに入れてから、ログイン状態を保存する。
 * Cookie の名前と中身（分け方・エンコード）は、アプリと同じ @supabase/ssr に作らせる（自分で組み立てない）。
 */

const userAuthFile = 'playwright/.auth/user.json';
const adminAuthFile = 'playwright/.auth/admin.json';

async function signInWithApi(
  context: BrowserContext,
  baseURL: string | undefined,
  email: string,
  password: string,
) {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!supabaseUrl || !anonKey) {
    throw new Error('NEXT_PUBLIC_SUPABASE_URL と NEXT_PUBLIC_SUPABASE_ANON_KEY を .env.local に設定してください');
  }
  if (!baseURL) {
    throw new Error('playwright.config.ts の use.baseURL が設定されていません');
  }

  // @supabase/ssr がログインのあとに書こうとする Cookie を、ここに集める
  const jar = new Map<string, { value: string; options: CookieOptions }>();
  const supabase = createServerClient(supabaseUrl, anonKey, {
    cookies: {
      getAll: () => [...jar].map(([name, { value }]) => ({ name, value })),
      setAll: (cookies: { name: string; value: string; options: CookieOptions }[]) => {
        for (const { name, value, options } of cookies) {
          if (!value || options.maxAge === 0) jar.delete(name);
          else jar.set(name, { value, options });
        }
      },
    },
  });

  const { error } = await supabase.auth.signInWithPassword({ email, password });
  if (error) throw new Error(`Supabase の API でのログインに失敗しました（${email}）: ${error.message}`);
  if (jar.size === 0) throw new Error('ログインしたのに Cookie が作られませんでした');

  await context.addCookies(
    [...jar].map(([name, { value, options }]) => ({
      name,
      value,
      url: baseURL,
      httpOnly: options.httpOnly ?? false,
      secure: options.secure ?? false,
      // @supabase/ssr の既定（sameSite: lax）と同じ
      sameSite: 'Lax' as const,
      expires: options.maxAge ? Math.floor(Date.now() / 1000) + options.maxAge : -1,
    })),
  );
}

setup('通常のユーザーとして認証します（Supabase の API）', async ({ page, context, baseURL }) => {
  const email = process.env.E2E_TEST_USER_ADDRESS;
  const password = process.env.E2E_TEST_USER_PASSWORD;
  if (!email || !password) {
    throw new Error('E2E_TEST_USER_ADDRESS and E2E_TEST_USER_PASSWORD must be set');
  }

  await signInWithApi(context, baseURL, email, password);

  // ログインが要るページが開ける（/signin に飛ばされない）ことを確かめてから保存する
  await page.goto('/settings/profile');
  await expect(page).toHaveURL(/\/settings\/profile$/);

  await context.storageState({ path: userAuthFile });
});

setup('管理者として認証します（Supabase の API）', async ({ page, context, baseURL }) => {
  const email = process.env.E2E_TEST_ADMIN_ADDRESS;
  const password = process.env.E2E_TEST_ADMIN_PASSWORD;
  if (!email || !password) {
    console.log('E2E_TEST_ADMIN_ADDRESS and E2E_TEST_ADMIN_PASSWORD are not set, skipping admin auth setup');
    return;
  }

  await signInWithApi(context, baseURL, email, password);

  // 管理画面が開ける（/signin や / に飛ばされない）ことを確かめてから保存する
  await page.goto('/admin');
  await expect(page).toHaveURL(/\/admin$/);

  await context.storageState({ path: adminAuthFile });
});

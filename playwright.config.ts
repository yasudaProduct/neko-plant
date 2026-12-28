import { defineConfig, devices } from '@playwright/test';

/**
 * E2E を流す相手（環境変数 E2E_TARGET）。→ doc/02-development/testing.md
 * - dev（既定）: `next dev` を :3001 で起動し、全部のプロジェクトを流す
 * - workers: 本番と同じ Workers 向けのビルドを workerd（`opennextjs-cloudflare preview`、:8787）で動かし、
 *   デスクトップのテスト（未認証・一般ユーザー・管理者）を流す。ビルドはしないので、先に `npx @opennextjs/cloudflare build` を済ませておく
 */
const target = process.env.E2E_TARGET ?? 'dev';
if (target !== 'dev' && target !== 'workers') {
  throw new Error(`E2E_TARGET は dev か workers にしてください（今の値: ${target}）`);
}
const isWorkers = target === 'workers';

// AI 判定は mock にする（費用が掛からない）。テストの数やリトライで、本番向けの上限
// （src/core/plant-identification/limits.ts）に掛からないよう緩める。
// dev は next dev の環境変数で、workers はプレビューの --var で渡す（Worker に埋め込まれた .env.local の値より優先される）
const e2eAiVars = {
  AI_PROVIDER: 'mock',
  AI_IDENTIFY_RATE_LIMIT_PER_MINUTE: '1000',
  AI_IDENTIFY_RATE_LIMIT_PER_DAY: '10000',
};

// 本番と同じビルドでは、開発用のログイン画面（/signin/dev）でログインできない。そのため、ログインの準備は
// Supabase の API で行い（auth-api.setup.ts）、その画面を使うテスト（@dev-login）は流さない。
// 画面の幅で変わるテスト（@mobile）は、動かす環境（Node.js か workerd か）に左右されないので、dev だけで流す
const workersProjects = [
  // セットアップ
  { name: 'workers-auth', testMatch: 'auth-api.setup.ts' },
  // 未認証
  {
    name: 'workers-public',
    use: { ...devices['Desktop Chrome'] },
    grep: /@public/,
    grepInvert: /@mobile|@dev-login/,
  },
  // 一般ユーザー
  {
    name: 'workers-user',
    use: { ...devices['Desktop Chrome'], storageState: 'playwright/.auth/user.json' },
    dependencies: ['workers-auth'],
    grep: /@user/,
    grepInvert: /@mobile|@dev-login/,
  },
  // 管理者
  {
    name: 'workers-admin',
    use: { ...devices['Desktop Chrome'], storageState: 'playwright/.auth/admin.json' },
    dependencies: ['workers-auth'],
    grep: /@admin/,
    grepInvert: /@mobile|@dev-login/,
  },
];

// 実行時の変数は、ビルドのときに Worker に埋め込まれた .env.local の値が使われる（AI 判定の設定だけは上の値で上書きする）。
// :8787 は wrangler の既定のポートで、dev サーバー（:3001）とぶつからない。
// 手元で動いているプレビュー（`npm run preview` など）は使い回さない。AI 判定の設定が .env.local のままなので、本物の AI を呼ぶことがある。
// :8787 が使われていると、テストを始める前に止まる（先にそのプレビューを止めておく）
const workersServer = {
  command: [
    'npx @opennextjs/cloudflare preview --port 8787',
    ...Object.entries(e2eAiVars).map(([key, value]) => `--var ${key}:${value}`),
  ].join(' '),
  url: 'http://localhost:8787',
  reuseExistingServer: false,
  timeout: 2 * 60 * 1000,
  env: { WRANGLER_SEND_METRICS: 'false' },
};

export default defineConfig({
  testDir: './e2e',
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 1,
  workers: process.env.CI ? 2 : 4,
  reporter: [
    ['html'],
    ['list']
  ],
  globalSetup: './e2e/global-setup.ts',
  timeout: 60 * 1000, // 60 seconds per test
  use: {
    baseURL: isWorkers ? workersServer.url : 'http://localhost:3001',
    navigationTimeout: 3 * 60 * 1000, // 3 minutes
    actionTimeout: 10 * 1000, // 10 seconds
    headless: true,
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
    video: 'retain-on-failure',
  },


  /* Configure projects for major browsers */
  projects: isWorkers ? workersProjects : [
    // セットアップ
    { name: 'auth', testMatch: 'auth.setup.ts' },

    // デスクトップ × 未認証
    {
      name: 'desktop-public',
      use: { ...devices['Desktop Chrome'] },
      grep: /@public/,
      grepInvert: /@mobile/,
    },
    // デスクトップ × 一般ユーザー
    {
      name: 'desktop-user',
      use: { ...devices['Desktop Chrome'], storageState: 'playwright/.auth/user.json' },
      dependencies: ['auth'],
      grep: /@user/,
      grepInvert: /@mobile/,
    },
    // デスクトップ × 管理者
    {
      name: 'desktop-admin',
      use: { ...devices['Desktop Chrome'], storageState: 'playwright/.auth/admin.json' },
      dependencies: ['auth'],
      grep: /@admin/,
      grepInvert: /@mobile/,
    },

    // モバイル（必要なものだけ有効化）
    {
      name: 'mobile-public',
      use: { ...devices['Pixel 5'] },
      grep: /@public.*@mobile/,
    },
    {
      name: 'mobile-user',
      use: { ...devices['Pixel 5'], storageState: 'playwright/.auth/user.json' },
      dependencies: ['auth'],
      grep: /@user.*@mobile/,
    },
    // {
    //   name: 'no-auth',
    //   use: { ...devices['Desktop Chrome'] },
    //   testIgnore: ['**/admin-protection.test.ts', '**/plant-registration.test.ts', '**/authentication.test.ts', '**/plant-detail.test.ts', '**/evaluation-system.test.ts'],
    //   testMatch: ['**/neko-plant.test.ts', '**/plant-registration-unauth.test.ts', '**/plant-search.test.ts'],
    // },
    // {
    //   name: 'authenticated',
    //   use: {
    //     ...devices['Desktop Chrome'],
    //     storageState: 'playwright/.auth/user.json',
    //   },
    //   dependencies: ['auth'],
    //   testMatch: ['**/admin-protection.test.ts', '**/authenticated-screenshots.test.ts', '**/plant-registration.test.ts', '**/authentication.test.ts', '**/plant-detail.test.ts', '**/evaluation-system.test.ts'],
    // },

    // {
    //   name: 'firefox',
    //   use: { ...devices['Desktop Firefox'] },
    // },
    // {
    //   name: 'webkit',
    //   use: { ...devices['Desktop Safari'] },
    // },

    /* Test against mobile viewports. */
    // {
    //   name: 'Mobile Chrome',
    //   use: { ...devices['Pixel 5'] },
    // },
    // {
    //   name: 'Mobile Safari',
    //   use: { ...devices['iPhone 12'] },
    // },

    /* Test against branded browsers. */
    // {
    //   name: 'Microsoft Edge',
    //   use: { ...devices['Desktop Edge'], channel: 'msedge' },
    // },
    // {
    //   name: 'Google Chrome',
    //   use: { ...devices['Desktop Chrome'], channel: 'chrome' },
    // },
  ],

  /* Run your local dev server before starting the tests */
  webServer: isWorkers ? workersServer : {
    command: 'npm run dev -- --port 3001',
    url: 'http://localhost:3001',
    reuseExistingServer: !process.env.CI,
    env: (() => {
      const env: { [key: string]: string } = {};
      if (process.env.NEXT_PUBLIC_SUPABASE_URL) env.NEXT_PUBLIC_SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL;
      if (process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY) env.NEXT_PUBLIC_SUPABASE_ANON_KEY = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
      if (process.env.SUPABASE_SERVICE_ROLE_KEY) env.SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
      if (process.env.DATABASE_URL) env.DATABASE_URL = process.env.DATABASE_URL;
      // AI 判定の設定（上の e2eAiVars）
      return { ...env, ...e2eAiVars };
    })(),
  },
});

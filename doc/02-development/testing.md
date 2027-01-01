# テスト

3 種類のテストがあります。

| 種別 | ツール | 対象 | コマンド |
| --- | --- | --- | --- |
| ユニット | Vitest | core、Server Actions、ライブラリ関数 | `npm test` |
| E2E | Playwright | 主要なユーザーフロー | `npm run e2e`（Workers 向けのビルドに対しては `E2E_TARGET=workers npm run e2e`） |
| DB | pgTAP | RLS・ストレージポリシー | `npm run test:db` |

## ユニットテスト（Vitest）

```bash
npm test              # watch
npm run test:coverage # カバレッジ付きで1回実行
npm run test:ui       # Vitest UI
```

- 対象: `src/__test__/**/*.{test,spec}.{ts,tsx}`
- 環境: `jsdom`、セットアップは `src/__test__/setup.ts`
- Prisma / Supabase は**モック**してロジックを検証します
- core（`src/core/`）は db を引数で受け取るので、`vi.mock` でモジュールを差し替えず、**モックの db をそのまま渡します**。
  core に移した Server Actions のテストは「ログインの確認と、core の結果の変換」だけにします（[core.md](../03-architecture/core.md#テスト)）

現在のカバー範囲:

```
src/__test__/actions/  neko / plant / plant-identification / post / user の各 Server Action
src/__test__/app/      admin（管理画面の権限の変更。core の結果の変換）/ settings/account（退会。Auth のユーザーと Storage の画像を消す順番と、失敗の扱い）
src/__test__/core/     result（成功・失敗の形）/ id / pagination / validation（入力の検証）/ storage-path（画像パスの検証）/ neko（猫種の一覧）
                       post（投稿の一覧・詳細・サイト全体の集計・作成・削除・いいね）/ coexistence（共存実績の集計・ランクと文言）
                       user（ログインしたユーザー、プロフィール・プロフィールの集計・植物コレクション、プロフィールの更新・画像の変更、退会で消す画像の収集）
                       pet（公開用と自分用の猫の一覧、猫の追加・編集・削除）
                       plant（植物の一覧・検索・詳細・追加・編集・削除、植物名の正規化と正規化キーでの照合）
                       plant-identification（AI 判定の回数の上限・判定の記録・候補の整形と既存の植物との突き合わせ）
                       admin（管理者の確かめ方、ダッシュボードの集計・ユーザーの一覧・権限の変更）
src/__test__/lib/      client-image / core-adapter / notion / pet / pg-pool-options / report-error
```

`.env.local` がない CI でも動くよう、`vitest.config.ts` が必須キーにデフォルト値を補完します。

## E2Eテスト（Playwright）

```bash
npx playwright install    # 初回のみ
npm run seed:e2e          # テストデータ投入
npm run e2e
npm run e2e:ui            # UIモード
npx playwright show-report
```

`webServer` 設定により **:3001 で dev サーバーが自動起動**します
（`reuseExistingServer` は非CI時のみ有効）。

### グローバルセットアップ

`e2e/global-setup.ts` が実行前に:

1. `scripts/e2e-seed.ts` を実行してテストデータを投入
   （`NODE_ENV=production` なら例外を投げて中断）
2. `/`, `/signin`, `/signin/dev`, `/terms`, `/privacy` を fetch して dev サーバーをウォームアップ

`/news` は Notion API 依存のためウォームアップ対象外です。
`E2E_TARGET=workers` のときも同じ fetch をします（本番と同じビルドの `/signin/dev` は、「このページは開発環境でのみ利用可能です」と出すだけのページになりますが、問題ありません）。

### プロジェクトとタグ

テストは**タグ（`@public` / `@user` / `@admin` / `@mobile`）で振り分け**られます。
開発用のログイン画面（`/signin/dev`）を使うテストには、さらに **`@dev-login`** を付けます。
本番と同じビルドではこの画面でログインできないので、[Workers 向けのビルドに対して流す](#workers-向けのビルドに対して流す)ときに外すためです。

| プロジェクト | デバイス | 認証状態 | 対象タグ |
| --- | --- | --- | --- |
| `auth` | — | — | `auth.setup.ts`（セットアップ専用） |
| `desktop-public` | Desktop Chrome | 未認証 | `@public`（`@mobile` 除く） |
| `desktop-user` | Desktop Chrome | 一般ユーザー | `@user`（`@mobile` 除く） |
| `desktop-admin` | Desktop Chrome | 管理者 | `@admin`（`@mobile` 除く） |
| `mobile-public` | Pixel 5 | 未認証 | `@public` かつ `@mobile` |
| `mobile-user` | Pixel 5 | 一般ユーザー | `@user` かつ `@mobile` |
| `workers-auth` | — | — | `auth-api.setup.ts`（セットアップ専用。Supabase の API でログインする） |
| `workers-public` | Desktop Chrome | 未認証 | `@public`（`@mobile`・`@dev-login` 除く） |
| `workers-user` | Desktop Chrome | 一般ユーザー | `@user`（`@mobile`・`@dev-login` 除く） |
| `workers-admin` | Desktop Chrome | 管理者 | `@admin`（`@mobile`・`@dev-login` 除く） |

`workers-` で始まる4つは `E2E_TARGET=workers` のときだけあり、そのときはこの4つだけになります。

```bash
npm run e2e -- --project=desktop-public
```

`auth` プロジェクト（`E2E_TARGET=workers` のときは `workers-auth`）が `playwright/.auth/{user,admin}.json` にセッションを保存し、
他プロジェクトが `storageState` として読み込みます。

> **新しいテストを書いたら必ずタグを付けてください。** タグがないとどのプロジェクトにも拾われず、
> 実行されないまま気づかれません。

### Workers 向けのビルドに対して流す

`npm run e2e` は `next dev`（Node.js）に対して流すので、本番（Cloudflare Workers）と同じ Workers 用のビルドと workerd の組み合わせは確かめられません。
`E2E_TARGET=workers` を付けると、Workers 向けのビルドを手元の workerd（`opennextjs-cloudflare preview`、:8787）で動かし、
デスクトップのテスト（未認証・一般ユーザー・管理者）を流します。CI では `playwright.yml` の `e2e (workers)` が毎回流します。

```bash
npx supabase start                   # DB はローカルの Supabase に繋ぐ（wrangler.jsonc の localConnectionString）
npx @opennextjs/cloudflare build     # 先にビルドする（playwright.config.ts はビルドしない）
E2E_TARGET=workers npm run e2e
```

- 本番と同じビルドでは開発用のログイン画面（`/signin/dev`）でログインできないので、ログインの準備は `e2e/auth-api.setup.ts`（`workers-auth`）が
  Supabase の API で行います。テストを流す側からメールとパスワードでログインし、アプリと同じ `@supabase/ssr` に作らせた Cookie をブラウザに入れて保存します。
  `/signin/dev` を使うテスト（`@dev-login`）は流しません
- `@mobile` のテストは流しません。画面の幅による違いは、動かす環境（Node.js か workerd か）に左右されないので、dev の組で足ります
- 実行時の変数は、ビルドのときに Worker に埋め込まれた `.env.local` の値が使われます（[deployment.md](../04-operations/deployment.md#手元で動かす)）。
  `.env.local` やコードを変えたら、ビルドし直してください。[AI 判定の設定](#ai判定のモック)だけは、プレビューの `--var` で上書きします
- 既に動いているプレビュー（`npm run preview` など）は使い回しません。AI 判定の設定が `.env.local` のままなので、本物の AI を呼ぶことがあるためです。
  :8787 が使われているとテストを始める前に止まるので、先にそのプレビューを止めてください
- `E2E_TARGET` に `dev`・`workers` 以外の値を入れると、設定を読むところで止まります

### AI判定のモック

以下を強制します（`playwright.config.ts` の `e2eAiVars`）。dev は `webServer.env` で `next dev` に、`E2E_TARGET=workers` はプレビューの `--var` で
Worker に渡します（Worker では、ビルドのときに埋め込まれた `.env.local` の値より優先されます）。
上限を緩めないと、投稿フローのテストが本番向けの上限（`src/core/plant-identification/limits.ts`）に掛かって落ちます。

```
AI_PROVIDER=mock
AI_IDENTIFY_RATE_LIMIT_PER_MINUTE=1000
AI_IDENTIFY_RATE_LIMIT_PER_DAY=10000
```

外部APIを叩かず、テスト数やリトライがレート制限に掛からないようにするためです。

### テストデータ

`npm run seed:e2e`（`scripts/e2e-seed.ts`）が行うこと:

1. 既存テストデータのクリーンアップ（ユーザーと猫種マスタ以外）
2. Supabase Auth 経由でテストユーザー・管理者を作成/更新
3. 植物データと、猫・投稿のシード（猫種マスタはマイグレーションで投入されるため触らない）

必要な環境変数は `E2E_TEST_USER_ADDRESS` / `E2E_TEST_USER_PASSWORD` /
`E2E_TEST_ADMIN_ADDRESS` / `E2E_TEST_ADMIN_PASSWORD`（[setup.md](./setup.md#e2eテスト用) 参照）。
管理者用が未設定の場合は管理者テストがスキップされます。

## DBテスト（pgTAP）

```bash
supabase start     # 起動していなければ
npm run test:db    # = supabase test db
```

RLS・ストレージポリシー・一意インデックスを**カタログから検証**し、
マイグレーションによる意図しない変更を検知します。

| ファイル | 内容 |
| --- | --- |
| `supabase/tests/01_rls_structure.sql` | テーブル一覧・RLS有効化・ポリシー完全一覧・対象ロール・権限・一意インデックス |
| `supabase/tests/02_rls_public_tables.sql` | public テーブルへの実アクセス挙動 |
| `supabase/tests/03_storage_posts_bucket.sql` | posts バケットの実アクセス挙動 |
| `supabase/tests/04_storage_profile_pet_buckets.sql` | profile / pet バケットの実アクセス挙動 |
| `supabase/tests/05_plant_name_unique.sql` | 植物名の正規化キー一意インデックスの挙動（表記揺れを弾くか） |

> **テーブル・ポリシー・一意インデックスを変更したら
> `01_rls_structure.sql` の一覧と `plan()` の件数も更新してください。**
> このテストは「更新し忘れたら失敗する」ように作られています（詳細は
> [../03-architecture/security.md](../03-architecture/security.md#pgtap-による退行検知)）。

## CI

| ワークフロー | トリガー | 内容 |
| --- | --- | --- |
| `pull_request.yml`（Check） | develop への PR、全ブランチへの push | `npm audit` / ESLint（reviewdog） / Vitest + Codecov / ビルド / Workers 向けのビルドと Worker の大きさ（[deployment.md](../04-operations/deployment.md#workers-build-ジョブが落ちたとき)） |
| `playwright.yml` | main・master・develop への push / PR | 2つの組で流す。`e2e (dev)`: Supabase 起動 → **pgTAP** → Prisma generate → E2E（全プロジェクト）。`e2e (workers)`: Supabase 起動 → Prisma generate → Workers 向けのビルド → E2E（`workers-` で始まるプロジェクト） |

Playwright ジョブは **pgTAP をブラウザインストールより先に実行**して早期に失敗させます（dev の組だけ）。
E2E レポートは失敗時もアーティファクトとして保存されます（`playwright-report-dev` / `playwright-report-workers`）。

詳細は [../04-operations/deployment.md](../04-operations/deployment.md) を参照してください。

## 関連ドキュメント

- [setup.md](./setup.md) — 環境変数
- [../03-architecture/security.md](../03-architecture/security.md) — pgTAP が守っているもの
- [../99-archive/testing-improvement-plan.md](../99-archive/testing-improvement-plan.md) — 改善計画（アーカイブ）

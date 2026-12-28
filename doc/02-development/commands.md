# コマンド早見表

## 開発

| コマンド | 説明 |
| --- | --- |
| `npm run dev` | 開発サーバー（Turbopack、:3000） |
| `npm run debug` | Node inspector 付きで起動 |
| `npm run build` | プロダクションビルド |
| `npm run start` | ビルド済みアプリを起動 |
| `npm run vercel-build` | `prisma generate` + ビルド（Vercel が使う） |
| `NEKO_BUILD_TARGET=workers npx next build` | Cloudflare Workers 向けの設定で Next.js のビルドだけを行う。Prisma の生成物が差し替わるかを確かめるときに使う（[database.md](../04-operations/database.md#workers-向けのビルド)） |
| `npm run preview` | OpenNext で Workers 向けにビルドし、手元の Workers（`wrangler dev`、:8787）で動かす。DB はローカルの Supabase（`supabase start`）に繋ぐ（[deployment.md](../04-operations/deployment.md#cloudflare-workers移行中)） |
| `npm run cf-typegen` | `wrangler.jsonc` のバインディングの型（`cloudflare-env.d.ts`）を作り直す。`wrangler.jsonc` のバインディングを変えたら実行してコミットする。先にビルドの出力（`.open-next/`）を消す。ビルドの出力があると、自分自身を呼ぶバインディング（`WORKER_SELF_REFERENCE`）の型が `.open-next/worker` を読む形に変わり、ビルドの前に確かめる CI と結果が変わるため |
| `npm run cf-typegen -- --check` | `cloudflare-env.d.ts` が `wrangler.jsonc` と合っているかだけを確かめる（ファイルは書き換えず、ずれていたら失敗する。ビルドの出力は消える）。CI の `workers-build` ジョブと同じ確認（[deployment.md](../04-operations/deployment.md#workers-build-ジョブが落ちたとき)） |
| `npm run lint` | ESLint（`src` が対象。設定は `eslint.config.mjs`） |

## テスト

| コマンド | 説明 |
| --- | --- |
| `npm test` | Vitest（watch モード） |
| `npm run test:coverage` | カバレッジ付きで1回実行 |
| `npm run test:ui` | Vitest UI |
| `npm run test:db` | pgTAP で RLS・ストレージポリシーを検証（要: `supabase start`） |
| `npm run e2e` | Playwright E2E（:3001 で dev サーバーを自動起動） |
| `E2E_TARGET=workers npm run e2e` | Workers 向けのビルドを :8787 の workerd（`opennextjs-cloudflare preview`）で動かし、デスクトップの E2E（未認証・一般ユーザー・管理者）を流す。先に `npx @opennextjs/cloudflare build` でビルドし、:8787 で動いているプレビューは止めておく（[testing.md](./testing.md#workers-向けのビルドに対して流す)） |
| `npm run e2e:ui` | Playwright UI モード |
| `npm run seed:e2e` | E2E/開発用データを投入 |
| `npx playwright install` | ブラウザのインストール（初回のみ） |
| `npx playwright show-report` | 直近のE2Eレポートを表示 |

詳細は [testing.md](./testing.md)。

## データベース

| コマンド | 説明 |
| --- | --- |
| `supabase start` | ローカルスタックを起動 |
| `supabase stop` | 停止 |
| `supabase status` | 接続情報とキーを表示 |
| `supabase db reset` | 全マイグレーション適用 + `seeds/*.sql` 投入（DBを作り直す） |
| `supabase migration new <名前>` | 空のマイグレーションを作成 |
| `supabase db diff -f <名前>` | ローカルDBの変更から差分マイグレーションを生成 |
| `supabase db diff --schema storage,auth,public -f <名前>` | storage/auth を含めて差分を出す |
| `npm run db:pull` | DB → `schema.prisma` 同期 + Prisma Client 再生成 |
| `npx prisma generate` | Prisma Client だけを作り直す（`src/generated/prisma` と、Workers 向けのビルドで使う `src/generated/prisma-workers`。`npm install` の postinstall でも走る） |

**`prisma db push` / `prisma migrate` は使いません。** `npx prisma db pull` を直接実行せず、`.env.local` を読み込む `npm run db:pull` を使います。
理由と手順は [../04-operations/database.md](../04-operations/database.md) を参照してください。

### 本番反映

```bash
supabase db push --dry-run   # 当たるSQLを確認
supabase db push             # 適用
```

通常は **main へのマージで GitHub Actions が自動実行**します。手動で流すのは例外時のみです。

### マイグレーション状態の修復

```bash
supabase migration list --linked                       # 適用状況を確認
supabase migration repair --status applied <タイムスタンプ>    # 適用済みとして記録
supabase migration repair --status reverted <タイムスタンプ>   # 未適用に戻す
```

## その他

```bash
# .env.local を読み込んで任意のコマンドを実行
./node_modules/.bin/dotenv -e .env.local -- <コマンド>
```

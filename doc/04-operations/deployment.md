# デプロイと CI/CD

## 構成

| 対象 | ホスティング | デプロイ契機 |
| --- | --- | --- |
| アプリ | Vercel | Vercel の Git 連携 |
| データベース | Supabase（本番プロジェクトのみ） | main へのマージで GitHub Actions が `supabase db push` |

アプリと DB の反映経路が**別々**である点に注意してください。
マイグレーションを伴う変更は、アプリのデプロイとDBの適用のどちらが先でも壊れないように設計する必要があります。

## ビルド

Vercel は `npm run vercel-build`（= `prisma generate && next build`）を使います。
`prisma generate` を挟むのは、Prisma Client がビルド時に必要なためです。
生成物（`src/generated/prisma` と `src/generated/prisma-workers`）はコミットしないので、ビルドのたびにここで作り直します（[database.md](./database.md#prisma-の構成)）。
Vercel のビルドは Workers 用の生成物（`prisma-workers`）を使いません（[database.md](./database.md#workers-向けのビルド)）。

### Node.js のバージョン

| 環境 | 指定場所 | 現在 |
| --- | --- | --- |
| CI | `pull_request.yml` / `playwright.yml` の `node-version` | 22.23.4 |
| ローカル | [setup.md](../02-development/setup.md) の推奨値 | 22.23.4 |
| Docker | `dockerfile` の `FROM` | `node:22.23.4-alpine` |
| Vercel | プロジェクト設定の Node.js Version（`package.json` に `engines` はない） | メジャーのみ選べる。パッチは Vercel が自動で配布する |

Node.js のセキュリティリリースが出たら、上の3か所（CI・setup.md・dockerfile）をまとめて上げる。
Vercel はメジャーしか選べないので、デプロイのビルドログか `process.version` で実際のパッチ版を確認する。
22.23.4 未満は Brotli デコーダの脆弱性（CVE-2026-111497）の対象。

## GitHub Actions

### `pull_request.yml`（Check）

**トリガー**: develop への PR / 全ブランチへの push / 手動実行

| ジョブ | 内容 |
| --- | --- |
| `security` | `npm audit --omit=dev --audit-level=high` |
| `lint` | reviewdog + ESLint（PRにインラインコメント） |
| `unit-tests` | `npm run test:coverage` → Codecov アップロード + PRにカバレッジコメント |
| `build` | `npm run build`（`lint` と `unit-tests` の成功後） |

`--omit=dev` にしているのは、devDependencies が本番ビルド成果物に含まれないためです。
**本番に出荷される依存のみを high 以上でゲート**します。

#### `security` ジョブが落ちたとき

1. `npm audit --omit=dev --audit-level=high` をローカルで再現し、依存経路（`npm ls <pkg> --omit=dev`）を確認する
2. パッチ版があれば更新する（`overrides` で押し込む場合は理由をコミットに書く）
3. パッチ版がなく、実行時に使われないビルド専用パッケージ経由なら、**`devDependencies` に置き直す**
   - Tailwind のプラグイン、ESLint/TypeScript 系などが該当する。`dependencies` に置くのは実行時に `import` / `require` されるものだけ
   - 経路の根元（`npm ls` で最上位に出るパッケージ）が `dependencies` に入っていないかを見る
   - 例: `tailwindcss-animate` は `tailwind.config.ts` から読み込むビルド時プラグインなのに `dependencies` にあったため、
     `braces`（GHSA-vfj7-8cjw-p6xm、`<=3.0.3` が対象で最新の 3.0.3 にも修正なし）が本番スコープに入って落ちた。`devDependencies` へ移して解消した
4. 実行時に使われるのにパッチ版がない場合は、ゲートを緩めずに代替パッケージへの置き換えを検討する

**Prisma の CLI は devDependencies に置いても本番スコープで監査されます。** `@prisma/client` が `prisma`（CLI）を任意の peer 依存に持つためです。
`package.json` の `overrides` の `effect` と `mysql2` は、このために置いています。どちらも Prisma が修正前の版に固定していて、`security` ジョブが落ちたためです。

| `overrides` | Prisma 側の固定 | 脆弱性 | CLI での使われ方 |
| --- | --- | --- | --- |
| `effect`（`3.22.6`） | `@prisma/config@7.10.1` が `effect@3.20.0` | ReDoS（GHSA-7589-6fvf-x4pw、`<=3.22.0` が対象） | 設定の読み込みだけ |
| `mysql2`（`3.27.0`） | `prisma@7.10.1` が `mysql2@3.24.4` | SQL インジェクション（GHSA-f763-mv98-7rv9、`<=3.24.6` が対象）。2026-12-22 の develop の CI で見つかった（12-20 の CI では出ていなかった） | MySQL のデータベースにつなぐときだけ読み込む。PostgreSQL を使うこのアプリでは読み込まれない |

どちらもアプリの実行時には載りません（本番のビルドで、Next.js が実行時に要るとしたファイルに入っていない）。
Prisma を更新したら `npm ls effect mysql2` を見て、Prisma 側が修正版を使うようになっていれば、`overrides` のその項目を外します。
同じ理由で本番スコープに入った `cross-spawn`（GHSA-ghv9-86vm-4v8m ほか。Windows のみが対象）は、lockfile 上で修正版の 7.1.2 に上げています。

devDependencies 側の high 以上は CI のゲート対象外のため、`npm audit`（`--omit=dev` なし）で時々確認する。
2026-10 に Vitest 4.1.12 へ更新し（`tinypool` への依存がなくなり、`@vitest/mocker` も修正版になる）、
`brace-expansion` を `npm audit fix` で 1.1.21 に上げた。
2026-12 に Next.js 16 と ESLint 9 に上げて、`--omit=dev` なしでも 0 件になった（ESLint 8 系の依存で出ていた moderate 11 件が消えた）。
以前に既知の誤検知として扱っていた `postcss-selector-parser`（GHSA-rj75-hqrm-r3gf）の連鎖の4件は、その時点の develop で既に出なくなっていた。
ESLint 9 は 2026-07 にサポートが終わっているが、eslint-config-next 16 に入っているプラグイン（eslint-plugin-react・import・jsx-a11y）が 10 に対応していないため、9 のままにしている。
対応したら 10 に上げる（`npm view eslint-plugin-react peerDependencies` などで確かめる）。

2026-12-22 には `--omit=dev` なしで 4 件（critical 1・high 2・moderate 1）が出た。
high の 2 件は、jsdom 26 が使う `parse5` 7.2.1（GHSA-wp8c-jm64-5g84。細工した HTML を読ませると止まる）と、それを使う jsdom 自体。
jsdom 26 は parse5 7 系しか使えないので、jsdom を 31 に上げて parse5 を修正版の 8.1.1 にした。
jsdom 30 以降は Node.js 22.22.2 以上が要る（[Node.js のバージョン](#nodejs-のバージョン) の 22.23.4 は満たす）。
残りの 2 件は `npm audit fix` で同じ系列の修正版にした。
`vite` 6.4.5（critical、GHSA-p4f5-76q4-ffq7。ネットワークに公開した開発サーバーで外からコードを動かされる）は 6.4.6 に、
`semver` 6.3.1（moderate、GHSA-rfgr-cjwv-66j6。バージョンの範囲の解析が極端に遅くなる）は 6.3.2 にした。
vite はこのリポジトリでは Vitest の中で動くだけで、ネットワークに公開する開発サーバーは立てていない。semver 6 は Babel と ESLint のプラグインが使う。
vite は `npm update vite` で上げない。Vitest 4 は vite 8 も受け付けるので、Vitest の下に vite 8 が別に入る（`@vitejs/plugin-react` 4 が vite 6 までなので、今の vite 6 も残る）。

#### devDependencies を更新するときの npm のバグ

npm 10（Node 22 同梱の 10.9.9 まで）で Vitest 4 を入れようとすると、`npm install` が
`Cannot read properties of null (reading 'edgesOut')` で落ちる（optional peer の解決で起きる arborist のバグ）。
その場合は npm 11 で入れてから、npm 10 で lockfile を整え直す。

```bash
npx -y npm@11 install -D <pkg>@<version>
npm install --package-lock-only   # npm 11 が外す @esbuild/* などの dev フラグを npm 10 の形式に戻す
```

できた lockfile は CI と同じ npm 10 の `npm ci` で入れられる。

#### `security` ジョブでは検出できないもの

CVE が採番されていないアドバイザリは `npm audit` の参照データに載らないことがある。
例えば Next.js の Server Actions の DoS（GHSA-p3m5-59mp-jv5r、2026-10-14 公開、15.5.28 で修正）は、
このアプリが該当するにもかかわらず `npm audit` では検出されなかった。
そのため、Next.js については [Next.js Blog](https://nextjs.org/blog) のセキュリティリリースと
[vercel/next.js の Security Advisories](https://github.com/vercel/next.js/security/advisories) を直接確認し、
使っている 16 系の最新のパッチに追従する。

`npm audit` に載っていても、high 未満なら `security` ジョブは落ちない。
2026-11-03 の 15.5.29 で直った3件（GHSA-7qx7-33qx-rqx2、GHSA-f3mh-rxg3-f5g2、GHSA-pc58-hwjq-p385。いずれも moderate）がその例で、
15.5.28 のままでも CI は緑だった。

2026-12 に Next.js 16（2026-12-15 のセキュリティリリースの 16.5.2）に上げた（[移行計画の 1-5](../05-backlog/cloudflare-migration-plan.md#1-5-nextjs-16-に上げるd9)）。
15 系のセキュリティリリースが **2027-01-31 まで**の予定だったため（[Support Policy](https://nextjs.org/support-policy)）。
16 系のサポート期間も Support Policy で確かめる。

`package.json` の `overrides` に置いていた `sharp` と、`next` 配下の `postcss` は、Next.js 15.5 系が修正前の版を固定・許容していたために置いたもので、
Next.js 16 に上げたときに外した。16.5.2 は `sharp` を `^0.35.6`、`postcss` を `8.5.23` で指定していて、どちらも修正版
（`sharp` は librsvg の脆弱性 CVE-2026-96889 / GHSA-wq5f-xc86-pv6w を直した 0.35.5、`postcss` は 8.5.18）以上になっている。
Next.js を更新するときは `npm ls sharp postcss` で解決結果を確かめ、修正前の版に戻っていたら `overrides` で押し込む。

### `playwright.yml`（Playwright Tests）

**トリガー**: main / master / develop への push・PR

**ランナー**: `ubuntu-24.04` に固定（`ubuntu-latest` は 2026-10〜11 に Ubuntu 26.04 へ段階移行しており、
移行先で Playwright 1.58 のブラウザインストールが失敗したため）。OS を上げるときは Playwright と
Supabase CLI がその OS に対応しているかを先に確認する。

1. Supabase CLI（2.109.1）をインストール
2. `supabase start`（studio, edge-runtime, imgproxy, mailpit を除外）
3. API のヘルスチェック待ち
4. **`supabase test db`（pgTAP）** ← ブラウザインストールより先に実行して早期失敗させる
5. `supabase status` から接続情報を取得し `.env.local` を生成（`AI_PROVIDER=mock`）
6. `prisma generate`
7. Playwright ブラウザをインストール（`playwright.config.ts` のプロジェクトは Desktop Chrome / Pixel 5 のみのため chromium だけ）
8. `npm run e2e`
9. レポートをアーティファクトとして保存（失敗時も）

スキーマと RLS/ストレージポリシーは `supabase start` 時に全マイグレーションが適用されるため、
**壊れたマイグレーションはここで検知**されます。実データのシードは Playwright の
`globalSetup`（`e2e/global-setup.ts` → `scripts/e2e-seed.ts`）が行います。

### `supabase-deploy.yml`（Deploy Supabase）

**トリガー**: main への push（`supabase/migrations/**` に変更がある場合のみ）／手動実行

```
supabase link --project-ref $SUPABASE_PROJECT_ID
supabase migration list --linked   # 適用状況をログに残す
supabase db push --dry-run         # 当たるSQLをログに残す
supabase db push                   # 適用
```

- `concurrency: supabase-production`（`cancel-in-progress: false`）で同一DBへの同時実行を防止
- `environment: production` — GitHub の Environment に保護ルールを設定すれば**手動承認**を挟めます

必要なシークレット: `SUPABASE_ACCESS_TOKEN` / `SUPABASE_DB_PASSWORD` / `SUPABASE_PROJECT_ID`

## ブランチ運用

```
feature/xxx ──▶ develop ──▶ main
                  │           │
                  │           ├──▶ Vercel が本番デプロイ
                  │           └──▶ GitHub Actions が supabase db push
                  │
                  └──▶ Check + Playwright が走る
```

PR は `develop` 向けに作成します。`main` へのマージが本番反映のトリガーです。

## リリース前チェックリスト

1. `develop` で Check と Playwright が緑になっている
2. マイグレーションを含む場合、`supabase db push --dry-run` の内容を確認した
3. 破壊的なスキーマ変更の場合、アプリの新旧どちらのバージョンでも動くか検討した
4. 新規テーブルがある場合、RLS と `supabase/tests/01_rls_structure.sql` を更新した
5. 環境変数を追加した場合、**Vercel 側にも設定した**（`.env.example` だけでは本番に効きません）

## 本番の環境変数

Vercel のプロジェクト設定に持ちます。`.env.example` は雛形であって反映経路ではありません。

| 変数 | 用途 |
| --- | --- |
| `NEXT_PUBLIC_APP_BASE_URL` | canonical / OGP / sitemap の基準URL |
| `DATABASE_URL` | アプリの DB 接続先（Supavisor 経由）。`sslmode` が無くても暗号化して繋ぐ（[database.md](./database.md#アプリから-db-への接続)） |
| `DIRECT_URL` | Prisma CLI（`db pull`）の接続先。アプリの実行時には使わない |
| `NEXT_PUBLIC_SUPABASE_URL` / `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Supabase クライアント |
| `SUPABASE_SERVICE_ROLE_KEY` | サーバー専用。退会時のストレージ削除等 |
| `AI_PROVIDER` / `GEMINI_API_KEY` | AI植物判定 |
| `NOTION_API_KEY` / `NOTION_DATABASE_ID` | お知らせ |
| `NEXT_PUBLIC_GOOGLE_ANALYTICS_ID` | GA4 |
| `GOOGLE_SITE_VERIFICATION` | Search Console の所有権確認 |
| `ERROR_WEBHOOK_URL` | サーバーエラーの通知先 |

## 関連ドキュメント

- [monitoring.md](./monitoring.md) — 死活監視・エラー通知・バックアップの運用
- [database.md](./database.md) — マイグレーションの運用ルール
- [../02-development/testing.md](../02-development/testing.md) — 各テストの詳細

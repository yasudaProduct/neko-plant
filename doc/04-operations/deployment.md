# デプロイと CI/CD

## 構成

| 対象 | ホスティング | デプロイ契機 |
| --- | --- | --- |
| アプリ | Cloudflare Workers（`neko-and-plant.com` はルートで公開。検証用の `cf.neko-and-plant.com` も同じ Worker で、Cloudflare Access の内側。[公開先](#公開先)） | **main へのマージ**で Workers Builds（[下の節](#デプロイworkers-builds)） |
| アプリ（移行期間中の戻し先） | Vercel | main へのマージで Vercel の Git 連携。移行計画の Phase 5 まで続ける（[戻し方](#本番を-vercel-に戻すロールバック)） |
| データベース | Supabase（本番プロジェクトのみ） | main へのマージで GitHub Actions が `supabase db push` |

アプリと DB の反映経路が**別々**である点に注意してください。
マイグレーションを伴う変更は、アプリのデプロイとDBの適用のどちらが先でも壊れないように設計する必要があります。

## ビルド

Vercel は `npm run vercel-build`（= `prisma generate && next build`）を使います。
`prisma generate` を挟むのは、Prisma Client がビルド時に必要なためです。
生成物（`src/generated/prisma` と `src/generated/prisma-workers`）はコミットしないので、ビルドのたびにここで作り直します（[database.md](./database.md#prisma-の構成)）。
Vercel のビルドは Workers 用の生成物（`prisma-workers`）を使いません（[database.md](./database.md#workers-向けのビルド)）。
本番の Cloudflare は、Workers Builds が `npx @opennextjs/cloudflare build` でビルドします（[下の節](#デプロイworkers-builds)）。

### Node.js のバージョン

| 環境 | 指定場所 | 現在 |
| --- | --- | --- |
| CI | `pull_request.yml` / `playwright.yml` の `node-version` | 22.23.4 |
| ローカル | [setup.md](../02-development/setup.md) の推奨値 | 22.23.4 |
| Docker | `dockerfile` の `FROM` | `node:22.23.4-alpine` |
| Vercel | プロジェクト設定の Node.js Version（`package.json` に `engines` はない） | メジャーのみ選べる。パッチは Vercel が自動で配布する |
| Cloudflare（Workers Builds） | `.node-version` | 22.23.4 |

Node.js のセキュリティリリースが出たら、上の4か所（CI・setup.md・dockerfile・`.node-version`）をまとめて上げる。
Vercel はメジャーしか選べないので、デプロイのビルドログか `process.version` で実際のパッチ版を確認する。
22.23.4 未満は Brotli デコーダの脆弱性（CVE-2026-111497）の対象。

## GitHub Actions

### `pull_request.yml`（Check）

**トリガー**: develop への PR / 全ブランチへの push / 手動実行

**環境変数**: GitHub Actions の秘密（Settings → Secrets and variables → Actions）から、`DATABASE_URL`・`NEXT_PUBLIC_SUPABASE_URL`・
`NEXT_PUBLIC_SUPABASE_ANON_KEY`・`SUPABASE_SERVICE_ROLE_KEY` を全ジョブに渡します。公開リポジトリなのでログは誰でも見られるため、
秘密を足すときは CI で本当に要るかを確かめます。お知らせ（Notion）の `NOTION_API_KEY`・`NOTION_DATABASE_ID` は要らないので、2026-12-28 から渡していません。ビルドの途中の sitemap はお知らせを空にし、
ログに `Missing NOTION_API_KEY environment variable` のエラーを出しますが、想定どおりでビルドは通ります（`playwright.yml` も同じく渡していない）。

| ジョブ | 内容 |
| --- | --- |
| `security` | `npm audit --omit=dev --audit-level=high` |
| `lint` | reviewdog + ESLint（PRにインラインコメント） |
| `unit-tests` | `npm run test:coverage` → Codecov アップロード + PRにカバレッジコメント |
| `build` | `npm run build`（`lint` と `unit-tests` の成功後） |
| `workers-build` | Cloudflare Workers 向けの確認（`lint` と `unit-tests` の成功後）。`npm run cf-typegen -- --check`（バインディングの型）→ `npx @opennextjs/cloudflare build` → `npx wrangler deploy --dry-run` で Worker の大きさを測り、圧縮前で 20 MiB を超えたら失敗。[落ちたとき](#workers-build-ジョブが落ちたとき) |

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

`overrides` の `terser`（`5.51.4`）は、OpenNext のために置いています。`@opennextjs/cloudflare@1.21.2` が使う `@node-minify/terser@10.5.0` が
`terser@5.46.0` に固定していて、moderate の脆弱性（GHSA-6jpm-p5cq-9q44。入力のソースマップの `sourcesContent` が出力に漏れる。`<5.51.3` が対象）に当たるためです。
`@opennextjs/cloudflare` はアプリが `getCloudflareContext` を読むので dependencies に置いていて、本番スコープで監査されます。
Cloudflare 向けのビルドは minify をしない（OpenNext が切っている）ので、terser は実際には動きません。
OpenNext を更新したら `npm ls terser` を見て、修正版を使うようになっていれば、`overrides` のこの項目を外します。

`overrides` の `ws`（`8.23.4`）は、Wrangler のために置いています。`wrangler@4.177.0` が使う `miniflare@5.20261217.1` が `ws@8.23.1` に固定していて、
high の脆弱性4件（GHSA-rx28-c24h-x234・GHSA-w7p6-25gg-jppr・GHSA-8862-65x6-997w・GHSA-25qv-j4h4-x525。どれも WebSocket のフレームを受け取ったときの DoS。
`8.0.0〜8.23.3` が対象）に当たるためです。2026-12-31 の PR の CI で見つかりました（12-29 の CI では出ていなかった）。
Wrangler は `@opennextjs/cloudflare`（dependencies）の peer 依存なので、devDependencies に置いていても本番スコープで監査されます。
`@supabase/realtime-js` も ws を使いますが、範囲が `^8.18.2` なので、同じ 8.23.4 になります。
miniflare は手元と CI で Worker を動かすときだけ使います。アプリは Supabase のリアルタイム機能を使っていない（`channel()` を呼んでいない）ので、
realtime-js も WebSocket を開きません（開くときも、実行環境の標準の WebSocket を使う）。
Wrangler を更新したら `npm ls ws` を見て、miniflare が修正版を使うようになっていれば、`overrides` のこの項目を外します。
同じときに出た `glob`（moderate。GHSA-ph72-6qx5-m2gq ほか。`@opennextjs/cloudflare@1.21.2` が `^14.0.6` で使う）は、
OpenNext のビルドでだけ使い、`security` ジョブ（high 以上）も止めないので、OpenNext の更新を待ちます。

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

2026-12-29 には `--omit=dev` なしで moderate が 1 件出た。Tailwind CSS 3 と、その中の postcss-nested が使う `postcss-selector-parser` 6.1.5
（GHSA-67xj-gfww-g738。細工したセレクタを読ませると解析に時間がかかり、CPU を使い切る。4.0.0-rc.0〜6.1.5 が対象）で、
`npm audit fix` で同じ系列の修正版の 6.1.6 にした。ビルドのときに自分の CSS を読むだけで、外からの入力は読まない。
6.1.6 は `cssesc` を中に取り込んだので、lockfile から `cssesc` も消えた。ビルドの CSS は変更の前後で同じだった。
Tailwind 3 は 6 系しか受け付けない（`^6.1.2`）ので、7 系には上げない。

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

#### `workers-build` ジョブが落ちたとき

Cloudflare Workers（移行中。[下の節](#cloudflare-workers移行中)）向けのビルドを、PR の段階で確かめるジョブです（2026-12-28 に足した）。
main にマージすると Workers Builds が同じビルドをして本番に出すので、ここで落ちる変更はマージしません。

| 落ちたステップ | 原因と直し方 |
| --- | --- |
| `Check Binding Types` | `wrangler.jsonc` のバインディングと `cloudflare-env.d.ts` が合っていない。`npm run cf-typegen` で作り直してコミットする。Worker の入口（`cloudflare-worker.mjs`）を変えたときも作り直す |
| `Build for Workers` | Workers 向けのビルドだけが通らない。`npx @opennextjs/cloudflare build`（か `npm run preview`）で手元で再現する。Vercel 向けの `build` ジョブとは、Prisma の生成物と Turbopack の設定が違う（[database.md](./database.md#workers-向けのビルド)） |
| `Check Worker Size` | Worker（圧縮前）が上限の目安（`pull_request.yml` の `WORKER_SIZE_LIMIT_KIB`。20 MiB）を超えた。まず、何が大きくなったかを調べる（下）。wrangler 自体が失敗したとき（`wrangler.jsonc` の誤りなど）と、wrangler の更新で出力の形が変わって `Total Upload` の行を読めないときも、このステップで落ちる（後者はエラーの文で分かるので、読み取りの式を直す） |

Worker の大きさは、Actions の実行結果のページ（Summary）に毎回出ます。2026-12-29 の時点で 13,779 KiB（gzip 3,306 KiB）です。
Cloudflare の上限は圧縮前の 64 MiB だけで、圧縮後の上限はありません（2026-12-28 に [Limits](https://developers.cloudflare.com/workers/platform/limits/#worker-size) で確認）。
20 MiB は、上限に当たる前に変化に気づくための目安です。大きくなったときは、次を疑います。

- Turbopack の追跡が広がって、Worker に要らないファイルが入った（移行計画の [P9](../05-backlog/cloudflare-migration-plan.md#prisma-の生成物について2026-12-11-に確認)。Next.js 16.5.1 で 58.2 MiB になった）
- 大きな依存を、サーバー側で読み込むようになった

手元で同じビルドをして `npx wrangler deploy --dry-run --outdir .wrangler/dry-run` を実行すると、Worker に入るファイルが `.wrangler/dry-run` に出るので、
大きいものから見る（[手元で動かす](#手元で動かす)）。2026-12-29 の時点では `cloudflare-worker.js`（入口の名前で出る）が 10,422 KiB、
Prisma のクエリコンパイラの Wasm が 3,357 KiB で、この2つの合計が `Total Upload` になる（`cloudflare-worker.js.map` は送られないので数えない）。
大きくなった理由がまっとうなら `WORKER_SIZE_LIMIT_KIB` を上げ、理由をコミットに書きます。

起動時間（上限 1 秒）は、Cloudflare に送らないと測れないので、このジョブでは確かめません。Workers Builds のデプロイのログに毎回出て
（2026-12-27 の最初のデプロイで 166 ms）、1 秒を超えるとデプロイが失敗します。

### `playwright.yml`（Playwright Tests）

**トリガー**: main / master / develop への push・PR

**ランナー**: `ubuntu-24.04` に固定（`ubuntu-latest` は 2026-10〜11 に Ubuntu 26.04 へ段階移行しており、
移行先で Playwright 1.58 のブラウザインストールが失敗したため）。OS を上げるときは Playwright と
Supabase CLI がその OS に対応しているかを先に確認する。

同じ手順を2つの組（matrix）で流します。片方が落ちても、もう片方は最後まで流れます（`fail-fast: false`）。

| 組 | E2E を流す相手 | 流すテスト |
| --- | --- | --- |
| `e2e (dev)` | `next dev`（Node.js） | 全部のプロジェクト。pgTAP もこちらだけで流す |
| `e2e (workers)` | 本番と同じ Workers 向けのビルドを、workerd（`opennextjs-cloudflare preview`）で動かしたもの | デスクトップのテスト（未認証・一般ユーザー・管理者。`@mobile` と `@dev-login` は除く。ログインは Supabase の API で行う。[testing.md](../02-development/testing.md#workers-向けのビルドに対して流す)） |

1. Supabase CLI（2.109.1）をインストール
2. `supabase start`（studio, edge-runtime, imgproxy, mailpit を除外）
3. Supabase の API（`/auth/v1/health`）が応答するのを待つ。2分たっても応答が無ければ、ここで失敗させる（`/health` はローカルの Supabase には無く 404 になるので使わない）
4. **`supabase test db`（pgTAP）** ← dev の組だけ。ブラウザインストールより先に実行して早期失敗させる
5. `supabase status` から接続情報を取得し `.env.local` を生成（`AI_PROVIDER=mock`）
6. `prisma generate`
7. `npx @opennextjs/cloudflare build` ← workers の組だけ。`.env.local` の値は Worker に埋め込まれ、実行時の変数として使われる
   （AI 判定の設定だけは、`playwright.config.ts` がプレビューの `--var` で上書きする）
8. Playwright ブラウザをインストール（`playwright.config.ts` のプロジェクトは Desktop Chrome / Pixel 5 のみのため chromium だけ）
9. `npm run e2e`（`E2E_TARGET` に組の名前を渡す）
10. レポートをアーティファクトとして保存（失敗時も。`playwright-report-dev` / `playwright-report-workers`）

スキーマと RLS/ストレージポリシーは `supabase start` 時に全マイグレーションが適用されるため、
**壊れたマイグレーションはここで検知**されます。実データのシードは Playwright の
`globalSetup`（`e2e/global-setup.ts` → `scripts/e2e-seed.ts`）が行います。
workers の組では、ビルドがシードより先に走ります。ビルドのときに DB の中身から作られて残るのは sitemap（1時間ごとに作り直す）だけで、
E2E はそれを見ていないので、順番の影響はありません。

#### `e2e (workers)` が落ちたとき

まず、`e2e (dev)` でも同じテストが落ちていないかを見ます。

- **`e2e (dev)` でも同じテストが落ちている**: アプリかテストの問題です。いつもどおり直します
- **`e2e (workers)` だけで落ちている**: Workers の上でだけ起きる問題です（OpenNext・workerd・Workers 用の Prisma の生成物・Hyperdrive・Images など）。
  本番でも同じことが起きるおそれがあるので、テストを外さずに原因を調べます
  1. アーティファクト `playwright-report-workers` で、落ちたテストの画面とエラーを見る
  2. ジョブのログの `Run E2E tests` で、`[WebServer]` の行を見る。Worker の `console.error`（`reportError` の構造化ログを含む）は、ここに出る
  3. 手元で再現する（[testing.md](../02-development/testing.md#workers-向けのビルドに対して流す)）
- **`Build for Workers` で落ちている**: Check の `workers-build` ジョブも落ちているはずです。[`workers-build` ジョブが落ちたとき](#workers-build-ジョブが落ちたとき) を見ます
- **webServer が起動しない**（`Timed out waiting 120000ms from config.webServer`）: ビルドの出力（`.open-next/`）が無いか、:8787 が使われています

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
                  │           ├──▶ Workers Builds が本番（neko-and-plant.com と cf.neko-and-plant.com）にデプロイ
                  │           ├──▶ Vercel にもデプロイ（移行期間中の戻し先。Phase 5 まで）
                  │           └──▶ GitHub Actions が supabase db push
                  │
                  └──▶ Check + Playwright が走る
```

PR は `develop` 向けに作成します。`main` へのマージが本番反映のトリガーです。
検証用の `cf.neko-and-plant.com` は本番と同じ Worker なので、`main` へのマージで一緒に更新されます。
`develop` へのマージでは、本番にも cf. にも出ません（移行計画の Phase 4 で、Workers Builds の本番ブランチを `main` に戻した）。

## リリース前チェックリスト

1. `develop` で Check と Playwright が緑になっている
2. マイグレーションを含む場合、`supabase db push --dry-run` の内容を確認した
3. 破壊的なスキーマ変更の場合、アプリの新旧どちらのバージョンでも動くか検討した
4. 新規テーブルがある場合、RLS と `supabase/tests/01_rls_structure.sql` を更新した
5. 環境変数を追加した場合、**Cloudflare 側に設定した**（Workers Builds のビルドの変数か、Worker の変数とシークレット。[置き分け](#環境変数)。
   `.env.example` だけでは本番に効きません）。移行期間中は、戻し先の Vercel 側にも設定した

## 本番の環境変数

本番は Cloudflare（Workers Builds のビルドの変数と、Worker の変数とシークレット。[置き分け](#環境変数)）に持ちます。
移行期間中は、戻し先の Vercel のプロジェクト設定にも同じものを持ちます。`.env.example` は雛形であって反映経路ではありません。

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

## Cloudflare Workers（移行中）

本番は、[移行計画](../05-backlog/cloudflare-migration-plan.md)の Phase 4 で Vercel から Cloudflare Workers（OpenNext）に切り替えました。
Phase 2〜3 では、Vercel の本番はそのままにして、検証用のサブドメインで同じアプリを動かして確かめました。
移行期間中（Phase 5 まで）は、main へのマージで Vercel にもデプロイを続け、戻し先にします（[戻し方](#本番を-vercel-に戻すロールバック)）。

### 公開先

- Worker `neko-plant` は、`wrangler.jsonc` の `routes` にある2つの入口で公開する
  - `neko-and-plant.com`: 本番。**ルート**（`neko-and-plant.com/*`）で、Vercel を向いた A レコード（`76.76.21.21`、プロキシあり）を残したまま、
    その手前で Worker がすべてのリクエストに答える。移行計画の Phase 4 で足し、2027-01-01 に切り替えた。DNS を変えずに切り替え、ルートを消すだけで Vercel に戻せるようにするため
  - `cf.neko-and-plant.com`: 検証用の**カスタムドメイン**。**Cloudflare Access のアプリで、許可した人だけが入れるようにする**（本番の DB に繋ぐため）。
    2026-12-27 に、最初のデプロイの前に設定した。移行計画の Phase 5 で外す
- **Worker から自分のサイトの URL に問い合わせない。** ルートの Worker が同じゾーンの URL を `fetch()` すると、Worker ではなく
  A レコードの行き先（Vercel）に届く（[Cloudflare の文書](https://developers.cloudflare.com/workers/configuration/routing/routes/)）。
  今は、写真の変換の元の画像は Supabase Storage の URL か、Worker の中の静的ファイル（`ASSETS` のバインディング）から取り、
  アプリも自分の URL を `fetch()` しない（2027-01-01 に確かめた）
- **ドメインの設定は `wrangler.jsonc` の `routes` が正。** `wrangler deploy` は、`routes` に書いたルートとカスタムドメインを Worker のすべてとして扱い、
  書いていないものを外す（[Cloudflare の文書](https://developers.cloudflare.com/workers/wrangler/configuration/#source-of-truth)。
  wrangler 4.177.0 は、ルートを Worker ごとに `PUT` し、カスタムドメインを `override_scope` 付きで送っている）。
  ダッシュボードの Domains & Routes で足したものは、次のデプロイで消える。足すときも外すときも、`routes` を直して PR にする。
  逆に、ダッシュボードでルートを消して Vercel に戻したあとで `routes` を戻し忘れると、次のデプロイでまたルートが付く
  （下の「[本番を Vercel に戻す](#本番を-vercel-に戻すロールバック)」）
- **カスタムドメインは、同じ名前の DNS レコード（A など）があると付けられない。** 2027-01-01 に本番をカスタムドメインで付け替えようとしたところ、
  Workers Builds のデプロイが `Hostname 'neko-and-plant.com' already has externally managed DNS records (A, CNAME, etc). Delete them first or try a different hostname. [code: 100117]`
  で失敗した（Worker のアップロードまでは通り、本番は Vercel のままだった）。wrangler 4.177.0 は、端末でない CI では上書きの指定
  （`override_existing_dns_record`）を付けて送る作りだが、API が断った（ビルドのトークンに DNS の権限が無いためかもしれないが、確かめていない）。
  A レコードを消してから付けると、付くまで名前が引けず、その答えを DNS のキャッシュがしばらく覚えるので、本番はルートにした（移行計画の Phase 4）
- `workers.dev` のアドレスとプレビュー URL は無効にしてある（`workers_dev: false`・`preview_urls: false`）。Access を通らずに入れる入口を作らないため
- Access は `cf.neko-and-plant.com` のホスト名で守る。アカウントの Workers をまとめて Access で守る設定は使わない。
  OpenNext のデプロイがキャッシュの書き込みに使う補助の Worker（`open-next-cache-populate`）まで止まるため
- Worker 単位の Access（Worker の Access タブ。Workers Builds の作る画面では「Cloudflare Access で保護」）も使わない。
  その Worker のすべてのドメインにかかるので、本番に切り替えたときに外し忘れると、本番にもログインが要るようになる
- **アカウントの workers.dev のサブドメインは登録しておく。** 補助の Worker は、デプロイのあいだだけ
  `open-next-cache-populate.<サブドメイン>.workers.dev` で動く（wrangler のリモートの開発セッション。`wrangler.jsonc` は読まないので、
  上の `workers_dev: false` は効かない）。サブドメインが無いと、Workers Builds のデプロイがキャッシュの書き込みで失敗する

### 本番を Vercel に戻す（ロールバック）

本番の Worker で困ったことが起き、すぐに直せないときの戻し方です。移行期間中（移行計画の Phase 5 まで）だけ使えます。
DB は共通なので、切り替えのあとに作られた投稿もそのまま残ります。
main へのマージで Vercel にもデプロイを続けているので、戻した先は main の最新のコードです。

1. Workers & Pages → `neko-plant` → Settings → Domains & Routes で、ルート `neko-and-plant.com/*` を消す。
   Vercel を向いた A レコードを残してあるので、消すとすぐに Vercel が答えるようになる。DNS は変えない
2. 開いて 526（Cloudflare が Vercel の証明書を受け付けない）が出たら、Vercel の証明書が切れている。
   Worker がすべてのリクエストに答えているあいだは、Vercel は証明書を取り直せない（確かめのリクエストも Worker が受けるため）。
   DNS → Records で A レコード `@` のプロキシを **DNS only** に変えると、Vercel に直接届くようになり、Vercel が取り直す
   （プロキシを通すと、Cloudflare は Vercel に https で繋ぐので、Vercel の証明書が要る。SSL/TLS は Full (strict)）
3. **main に次のマージをする前に**、`wrangler.jsonc` の `routes` から本番のルートを消す変更を main まで入れる。
   消さないと、次の Workers Builds のデプロイでまたルートが付く（上の「[公開先](#公開先)」）

Vercel の設定は変えません。

### 設定ファイル

| ファイル | 中身 |
| --- | --- |
| `wrangler.jsonc` | Worker の名前・公開先・入口（`main`）・互換日付・動かす場所（`placement`。下の「[Worker を動かす場所](#worker-を動かす場所)」）とバインディング（下の表）。`keep_vars: true` で、ダッシュボードで登録した変数をデプロイで消さない |
| `cloudflare-worker.mjs` | Worker の入口。OpenNext がビルドで作る `.open-next/worker.js` を包み、写真のキャッシュを足す（下の「[写真のキャッシュ](#写真のキャッシュ)」。処理は `src/lib/workers-image-cache.ts`）。wrangler がここから `.open-next/worker.js` までをまとめてバンドルするので、OpenNext のビルドの後でないと動かない |
| `open-next.config.ts` | キャッシュの置き場（R2 + D1 + メモリのキュー）と、Next.js のビルドコマンド（`NEKO_BUILD_TARGET=workers` を渡す。[database.md](./database.md#workers-向けのビルド)） |
| `public/_headers` | 静的ファイルのヘッダ。静的ファイルは Worker を通らずに返るので、`next.config.ts` の `headers()` が効かない。**同じセキュリティヘッダをここにも書いている**ので、片方を変えたらもう片方も合わせる。`/_next/static/*` は1年キャッシュする |
| `cloudflare-env.d.ts` | バインディングの型。`npm run cf-typegen` で作り直してコミットする（自分自身を呼ぶ `WORKER_SELF_REFERENCE` の型は、入口の `cloudflare-worker.mjs` を読む形になる）。Workers の実行環境の型は入れない（Next.js が使う DOM・Node.js の型とぶつかるため）ので、バインディングの型は名前だけが効き、中身は `any` になる。手元の `.env` も読まない |
| `.node-version` | Workers Builds の Node.js（CI と同じ） |

| バインディング | 中身 | 使い道 |
| --- | --- | --- |
| `NEXT_INC_CACHE_R2_BUCKET` | R2 `neko-plant-opennext-cache` | Next.js のキャッシュ（Notion のお知らせの `unstable_cache` と sitemap の ISR）。写真は今までどおり Supabase Storage |
| `NEXT_TAG_CACHE_D1` | D1 `neko-plant-tag-cache` | `revalidatePath` でキャッシュを捨てた記録（`revalidations` テーブル。OpenNext のデプロイが作る） |
| `HYPERDRIVE` | Hyperdrive `neko-plant-db` | DB への接続（[database.md](./database.md#cloudflare-workers-での接続)） |
| `IMAGES` | Cloudflare Images | `next/image` の変換（結果は Worker の入口でキャッシュする。下の「[写真のキャッシュ](#写真のキャッシュ)」） |
| `WORKER_SELF_REFERENCE` | この Worker 自身 | キャッシュの作り直しで自分を呼ぶ |
| `ASSETS` | 静的ファイル | OpenNext が使う |

キューは OpenNext のメモリのキューにしています。時間で古くなった sitemap を作り直すときの重複を、Worker のインスタンスの中でしか除きませんが、
sitemap へのアクセスは少ないので困りません。Durable Objects を使うキューは、キャッシュを使う箇所が増えたら検討します。

### Worker を動かす場所

`wrangler.jsonc` の `placement` で、Worker を **Supabase の DB（AWS の東京、`aws:ap-northeast-1`）に一番近い Cloudflare の拠点**で動かしています。
指定しないと、Worker はアクセスを受けた拠点でそのまま動きます。

- 1回の表示で DB に何度も続けて問い合わせるので、DB から遠い拠点で動くと、問い合わせのたびに DB まで往復します。
  2026-12-28 に日本から測ったときは、アクセスが米国の拠点（SJC）に着き、ページが本番（Vercel）より 0.4〜1.1 秒遅くなりました。
  この設定を入れたあと（写真のキャッシュと、詳細ページの2回読みの修正も入れたあと）の 2026-12-29 には、ほぼ同じ速さになりました
  （サーバーの処理の差は 0.1 秒より小さい。移行計画の [速度と制限の確認](../05-backlog/cloudflare-migration-plan.md#速度と制限の確認)）。
  Hyperdrive のドキュメントも、問い合わせを何度も続けて出す Worker にはこの設定を勧めています
- アクセスを受けるのと、静的ファイル（`/_next/static` など）を返すのは、今までどおりアクセスを受けた拠点です。Worker の処理だけが東京の近くに回ります
- Smart Placement（Cloudflare が場所を選ぶ）は使いません。選ぶには複数の場所から続けてアクセスが要るうえ、DB は1か所なので、場所を指定するほうが確実です
- どこで動いたかは、応答の `cf-placement` ヘッダで分かります（`remote-<拠点>` は回した先で動いた、`local-<拠点>` はアクセスを受けた拠点でそのまま動いた）。
  Cloudflare は、このヘッダを Smart Placement のベータが終わる前に無くすかもしれないと書いています
- wrangler が確かめるのは書き方だけです（`wrangler deploy --dry-run` が通っても、リージョン名の誤りは分からない）。リージョン名はデプロイのときに Cloudflare が確かめます
- 手元の `npm run preview` と CI の E2E は手元の workerd で動くので、この設定は効きません
- **Supabase のプロジェクトのリージョンを変えたら、この値も変えます**

### 写真のキャッシュ

`next/image` の写真（`/_next/image`）は、OpenNext が Cloudflare Images（`IMAGES`）で変換して返します。
OpenNext は、元の画像の `Cache-Control` に `immutable` があるとき（と `/_next/static/media` の画像）しか応答に `Cache-Control` を付けないので、
Supabase Storage の写真は、表示のたびに取り直して変換していました（2026-12-28 の確認で 1 枚 1.0〜1.9 秒。本番は 0.4〜0.5 秒。
移行計画の [写真の表示](../05-backlog/cloudflare-migration-plan.md#写真の表示v8)）。OpenNext には、これを変える設定がありません。
そこで、Worker の入口 `cloudflare-worker.mjs` で OpenNext を包み、変換した写真を Cache API に置いています（処理は `src/lib/workers-image-cache.ts`）。

- 置くのは `/_next/image` の GET で、200 の画像だけ。エラーや、`Set-Cookie` の付いた応答は置かない。ほかのリクエストは、そのまま OpenNext に渡す
- 鍵は `url`・`w`・`q` と、ブラウザの `Accept` から選ぶ形式（AVIF・WebP・元の形式）。形式は OpenNext と同じ決め方で選ぶ。
  `next.config.ts` の `images.formats` を変えたら、`src/lib/workers-image-cache.ts` の `IMAGE_FORMATS` も合わせる（合っていないとユニットテストが落ちる）
- 置く時間は 4 時間。応答には本番（Vercel）と同じ `Cache-Control: public, max-age=14400, must-revalidate` を付けるので、ブラウザにも残る。
  2 回目からは、置いてからの秒数を `Age` に入れて返すので、ブラウザに残る分を足しても、元の画像が変わってから最長 4 時間で入れ替わる。
  OpenNext が `Cache-Control` を付けた画像（`immutable`）は、その値のまま
- キャッシュは Cloudflare の拠点ごとにあり、拠点の間では共有されない。Worker は東京の近くで動く（上の `placement`）ので、置き場所も実質そこだけになる
- キャッシュが読めないときは、キャッシュを使わずに変換する（ログに `[image-cache]` が出る）
- 応答の `Cache-Status` ヘッダで、どうなったかが分かる。ブラウザの開発者ツールで見るときは、「キャッシュを無効にする」を付けて再読み込みする
  （ブラウザに残った写真は Worker まで届かないので、ヘッダが前のままになる）

  | `Cache-Status` | 意味 |
  | --- | --- |
  | `next-image; hit` | キャッシュから返した（変換していない） |
  | `next-image; fwd=uri-miss; stored` | 無かったので変換して返し、キャッシュに置いた |
  | `next-image; fwd=uri-miss` | 変換したが、置かなかった（エラーなど） |
  | 無い | キャッシュを通していない（`/_next/image` 以外、GET 以外、引数が足りない、キャッシュが読めない） |

- 2026-12-29 に cf. で確かめた: 同じ写真の 1 回目は 1.2 秒（`stored`）、2 回目からはキャッシュから 0.6 秒台（`hit`）で返った。本番（Vercel）は 0.5 秒前後
  （移行計画の [写真の表示](../05-backlog/cloudflare-migration-plan.md#写真の表示v8)）

- **急いで消したいとき**（削除した投稿の写真を、4 時間待たずに消すときなど）は、Cloudflare のダッシュボードで `neko-and-plant.com` のゾーンの
  Caching → Configuration → Purge Cache → Custom Purge を開き、Purge by で Tag を選んで `next-image` を入れ、Purge を押す。写真のキャッシュだけが全部消える
  （無料プランでも使える。Cache API に置いたものもタグで消せることは、2026-12-29 に Cloudflare の説明で確かめた。実際に消したことはまだ無い）。
  ブラウザに残った分は消せない
- 手元の `npm run preview` と CI の `e2e (workers)` でも、手元の模擬の Cache API（`.wrangler/` に保存）を通る
- 料金: Workers の料金の説明に Cache API の項目は無い（リクエストと CPU 時間は今までどおり数えられる）。Images の変換は「元画像と変換の組み合わせ」を
  月に 1 回数えるので、キャッシュしても数は減らない（無料枠は月 5,000 で、超えると新しい変換が `9422` のエラーになる。
  2027-01-01 の見積もりでは無料枠の約 2% なので、有料にしない。移行計画の Phase 4 の「事前」）
- OpenNext を上げるときは、`cloudflare-worker.mjs` の書き方（OpenNext の [Custom Worker](https://opennext.js.org/cloudflare/howtos/custom-worker) の説明）が
  変わっていないか、写真の処理が自分で `Cache-Control` を付けるようになっていないか、形式の選び方が変わっていないかを確かめる

### 環境変数

- `NEXT_PUBLIC_*` はビルドのときに JS に埋め込まれるので、Workers Builds のビルドの変数に置く。sitemap の事前生成で DB とお知らせ（Notion）を読むので、
  `DATABASE_URL` と `NOTION_API_KEY`・`NOTION_DATABASE_ID` もビルドの変数に要る（シークレットにする）
- 実行時に読む変数とシークレットは、Worker の設定（ダッシュボード）に置く。置き分けは移行計画の [5. 環境変数](../05-backlog/cloudflare-migration-plan.md#5-環境変数の置き場)
- **手元から `opennextjs-cloudflare deploy` / `upload` をしない。** OpenNext は `.env`・`.env.local`・`.env.production` などの中身を Worker に埋め込む
  （実行時の変数が優先され、無い変数だけ使われる）。手元から出すと `.env.local` の値が Worker に入るので、デプロイは Workers Builds だけで行う。
  このため `package.json` には `deploy` / `upload` のスクリプトを置いていない

### デプロイ（Workers Builds）

Cloudflare の Git 連携（Workers Builds）が、**`main` への push（マージ）で**ビルドとデプロイを行います（2026-12-27 に繋いだ）。
検証のあいだ（Phase 2〜3）は本番ブランチを `develop` にしていて、本番の切り替え（移行計画の Phase 4）で `main` に戻しました。
決めた理由と、繋いだときの結果は移行計画の [2-4](../05-backlog/cloudflare-migration-plan.md#2-4-デプロイ経路) にあります。

次の設定は**ダッシュボードにしか無い**ので、変えたらこの表も直します（Workers & Pages → `neko-plant` → Settings → Build）。

| 設定 | 値 |
| --- | --- |
| リポジトリ | `yasudaProduct/neko-plant`（ルートディレクトリはリポジトリの直下） |
| 本番ブランチ（Branch control） | `main`（Phase 4 で `develop` から戻した）。本番以外のブランチのビルド（プレビュー）は無効 |
| ビルドコマンド | `npx @opennextjs/cloudflare build` |
| デプロイコマンド | `npx @opennextjs/cloudflare deploy` |
| プレビューコマンド | `npx wrangler preview`（必須の欄なので既定の値を入れた。プレビューのビルドが無効なので動かない） |
| ビルドの変数 | `NEXT_PUBLIC_*` と、シークレットの `DATABASE_URL`・`NOTION_API_KEY`・`NOTION_DATABASE_ID`（上の「環境変数」）。`NEXT_PUBLIC_APP_BASE_URL` は `https://neko-and-plant.com`（Phase 4 で cf. の URL から変えた） |
| API トークン | Workers Builds が作った `neko-plant build token`（権限が広い。移行計画の「リスクと対策」） |

- コマンドは scope 付きの `@opennextjs/cloudflare` で書く。scope の無い `opennextjs-cloudflare` は npm で OpenNext の管理者とは別の人が押さえている名前で、
  依存が入っていないときに `npx` がそちらを取ってくるため（`package.json` のスクリプトは依存のコマンドを直接使うので、そのままでよい）
- ビルドの結果とログは、Worker の Deployments タブの下にある View build history で見る（ログは90日残る）。
  push（main へのマージ）で始まったビルドは、コミットに `Workers Builds: neko-plant` のチェックを付ける（2026-12-28 に develop で確認）。
  ダッシュボードや Deploy Hook から始めたビルドは、チェックを付けない
- PR の段階では、CI の `workers-build` ジョブが同じビルドを確かめる（[落ちたとき](#workers-build-ジョブが落ちたとき)）
- コードを変えずにビルドし直す（ビルドの変数を変えたときなど）には、ビルドの履歴の「…」から Retry build を使うか、Deploy Hook を呼ぶ。
  Deploy Hook は Settings → Builds → Deploy Hooks で、名前とブランチを決めて作り、表示された URL に `curl -X POST "<URL>"` を送る。
  **URL を知っていれば誰でもビルドを始められる**ので、人に渡したりコミットしたりしない。使い終わったら消す（いつでも作り直せる）
- 実行時の変数とシークレット（Worker の Settings → Variables and Secrets）は、ビルドし直さなくても反映される。`keep_vars: true` なので、デプロイでも消えない
- カスタムドメインを初めて付けたデプロイでは、名前解決できるまで少し時間がかかった（`cf` のレコードはそのデプロイで作られる）。
  デプロイの前に開いていると、「無い」という答えがしばらく残ることもある

### 手元で動かす

```bash
npx supabase start       # DB はローカルの Supabase に繋ぐ（wrangler.jsonc の localConnectionString）
npm run preview          # Workers 向けにビルドして、http://localhost:8787 で動かす
```

- 環境変数は `.env.local` が使われる（上のとおり Worker に埋め込まれる。手元だけなので問題ない）
- R2・D1・Images と、写真のキャッシュ（Cache API）は手元の模擬（`.wrangler/` に保存）で動く
- 本番のビルドなので、開発用のログイン（`/signin/dev`）は使えない。ログインが要る画面を手で確かめるときは、`next dev` でログインしてできた
  Cookie を使う（`localhost` の Cookie はポートをまたいで送られる）
- `E2E_TARGET=workers npm run e2e` で、CI の `e2e (workers)` と同じ E2E を流せる。このプレビューは使い回さず、AI 判定を mock にした
  プレビューを :8787 で起動し直して流すので、先にこのプレビューを止めておく（ビルドはそのまま使われる。
  [testing.md](../02-development/testing.md#workers-向けのビルドに対して流す)）

CI の `workers-build` ジョブと同じ確認は、次で再現できます。**`wrangler deploy` には必ず `--dry-run` を付けます**
（付けないと、wrangler にログインしていれば手元からデプロイされ、`.env.local` の値が Worker に入る）。

```bash
npm run cf-typegen -- --check                               # バインディングの型
npx @opennextjs/cloudflare build                            # Workers 向けのビルド
npx wrangler deploy --dry-run --outdir .wrangler/dry-run    # Total Upload が圧縮前の大きさ。Worker に入るファイルが .wrangler/dry-run に出る
```

`.wrangler/dry-run` の `worker.js` には `.env.local` の値も入るので、人に渡さない（`.wrangler/` は `.gitignore` に入っている）。

### 分かっていること

- `next/image` の最適化の応答には、元の画像の `Cache-Control` に `immutable` があるときしか `Cache-Control` が付かない（OpenNext の作り）。
  Supabase Storage の画像には付かず、同じ画像でも毎回変換が走っていたので、Worker の入口でキャッシュを足した（上の「[写真のキャッシュ](#写真のキャッシュ)」）
- AVIF の写真が本番より大きい（2026-12-28 の確認で約 1.5 倍）。Next.js 自身は、AVIF に変換するときに画質の値を下げる（75 なら 47 相当）が、
  OpenNext は `q` の値をそのまま Cloudflare Images に渡すため。直すなら `next.config.ts` の `images.qualities` にも関わるので、別に扱う
- Cloudflare Images の無料枠（変換の組み合わせが月 5,000）を超えると、新しい変換が `9422` のエラーになり、写真が出なくなる（上の「料金」）
- cf. では、ブラウザのコンソールに `/manifest.webmanifest` の CSP 違反が出る。ブラウザは manifest を Cookie なしで読みに行くので、
  Access がログイン画面（別のドメイン）へ転送し、その転送先を CSP が止めるため。Access の無い本番では起きない（2026-12-29 の V9）
- Workers Logs（`wrangler.jsonc` の `observability`）は、リクエストごとのログにリクエストのヘッダーも残す（ログイン中の Cookie が入りうる）。
  ログを人に渡すときは、アプリが出したログ（`reportError` の JSON など）の必要な値だけを写す。
  エラーを探すときは、Worker の Observability で scope（`identifyPlantFromImage` など）を検索する

## 関連ドキュメント

- [monitoring.md](./monitoring.md) — 死活監視・エラー通知・バックアップの運用
- [database.md](./database.md) — マイグレーションの運用ルール
- [../02-development/testing.md](../02-development/testing.md) — 各テストの詳細

# Vercel → Cloudflare Workers 移行計画

> **ステータス: 進行中（2026-12 に再開。2027-01-01 に本番を Cloudflare Workers に切り替えた。残りは Phase 4 の翌日以降の確認と、Phase 5 の後片付け）**。現行のデプロイ構成は [../04-operations/deployment.md](../04-operations/deployment.md) です。
>
> **再開の理由: アプリ版と API を作ることにしたため。** Expo（React Native）でアプリを作り、アプリが使う API を
> web とは別の Cloudflare Worker として立てます。業務ロジックは `packages/core` に置いて web（Server Actions）と API で共有し、
> DB へは両方とも Hyperdrive 経由で繋ぎます。web だけ Vercel に残すと、同じ core を Vercel（Node.js のシングルトン接続）と
> Workers（リクエストごとの接続 + Hyperdrive）の両方で運用することになり、環境変数・ログ・デプロイ経路も2か所に分かれます。
> そのため web も Cloudflare に移し、基盤を揃えます。
>
> 2026-10 に一度保留にしたときの再検討の条件（収益化する / Vercel の無料枠の上限に近づく）とは別の理由です。
>
> 本書が扱うのは **web（Next.js）の移行だけ**です。全体の順番は [mobile-app-plan.md](./mobile-app-plan.md#2-全体の順番)、
> API と core の設計は [api-plan.md](./api-plan.md) にあります。
> 移行が完了したら、本書の「後片付け」に挙げたドキュメントを更新し、本書は `99-archive/` へ移します。

## 1. 方針

| 項目 | 方針 |
| --- | --- |
| 移すもの | **Next.js アプリのホスティングだけ**（Vercel → Cloudflare Workers） |
| 移さないもの | Supabase（DB / Auth / Storage）。**データ移行は発生しない** |
| 実行方式 | [OpenNext の Cloudflare アダプタ](https://opennext.js.org/cloudflare)（`@opennextjs/cloudflare`）で Workers 上の Node.js 互換ランタイムに載せる。Edge ランタイム前提の旧 `next-on-pages`（Pages）は使わない |
| 進め方 | **両方で動く変更を先に Vercel で本番に出し、最後に基盤だけを切り替える**。切替の PR を小さくし、問題が出たときに原因を基盤に絞り込めるようにする |
| ロールバック | DB が共通なので、**本番の Worker のルートを外すだけ**で Vercel に戻せる（Vercel を向いた A レコードを残してある。次に main にマージする前に、`wrangler.jsonc` の `routes` も戻す。[Phase 4](#phase-4-本番の切替05日--監視) のロールバック）。安定するまで Vercel プロジェクトは消さない |

### 今回やらないこと

- 投稿画像の R2 への移行、DB の D1 化
- middleware を Node.js ランタイム（`runtime: "nodejs"`）に変えること。OpenNext ではこれが実験扱いのため、今の Edge middleware のまま移す
- API の Worker、モノレポ化（npm workspaces）、Expo アプリ。どれも本書の移行が終わってから進める（[api-plan.md](./api-plan.md)・[mobile-app-plan.md](./mobile-app-plan.md)）。
  ただし業務ロジックを `src/core/` に切り出す作業は、Vercel のまま進められるので Phase 1-2 に含める

当初はここに「Next.js 16 への更新（移行後に別で行う）」も入れていましたが、**移行の前に Vercel のまま 16 に上げる**ことにしました
（2026-12-13。[1-5](#1-5-nextjs-16-に上げるd9)。理由は下の「2026-12-13 の再確認」）。

### 調査時点の前提（2026-10-24）

| 項目 | 値 | 確認方法 |
| --- | --- | --- |
| `@opennextjs/cloudflare` | 1.20.13。peer は `next >=15.5.28 <16 \|\| >=16.4.1`、`wrangler ^4.148.0` | npm |
| 本リポジトリの Next.js | 15.5.28 → **そのままアダプタの対象範囲内** | `package-lock.json` |
| Prisma | 現在 6.4.1。安定版は **7.10.1**（`@prisma/client` / `@prisma/adapter-pg` とも） | npm |
| `prisma` CLI の `latest` タグ | **8.0.0-rc.27 を指している**（RC）。`npm i prisma@latest` は使わず、`7.10.1` を明示する | npm dist-tags |
| Prisma 7 の Node 要件 | `^20.19 \|\| ^22.12 \|\| >=24`。CI の 22.14.0 は条件を満たす | npm engines |

**2026-12-06 の再確認**（Phase 0 の P7）

| 項目 | 値 | 確認方法 |
| --- | --- | --- |
| `prisma` CLI の `latest` / `next` タグ | **8.0.0-rc.40**（2026-12-04 公開）。8 系に正式版はまだ無い | npm dist-tags / versions |
| `@prisma/client` / `@prisma/adapter-pg` の `latest` タグ | **7.10.1** のまま。8 系は `8.1.0-dev.*` だけで、RC も出ていない | 同上 |
| Prisma 8 の CLI | 「Prisma Developer Platform」の CLI として作り直されている。ORM の操作は `contract` / `migration` / `db` 系のコマンドに置き換わり、**このリポジトリが使う `prisma generate` と `prisma db pull` は存在しない**。Node 要件は `^22.18 \|\| ^24.11 \|\| >=26` | `prisma@8.0.0-rc.40` の README と同梱のコード |
| CI の Node.js | 22.23.4（上の表の 22.14.0 から更新済み）。Prisma 7・8 どちらの要件も満たす | `pull_request.yml` |

**判断: Phase 1-1 は 7.10.1 で進める。** Prisma 8 への移行は版の更新ではなく、スキーマの管理とクライアントの生成方法を
作り直す作業になります。8 の正式版が出てから、7 系の保守期間と移行手順を確認し、別の計画として評価します。
`npm i prisma` のように版を指定せずに入れると 8 の RC が入るので、`prisma` / `@prisma/client` / `@prisma/adapter-pg` は
**3つとも同じ版に固定**します。

**2026-12-12 の再確認**（Phase 0 の PoC）

| 項目 | 値 | 確認方法 |
| --- | --- | --- |
| `@opennextjs/cloudflare` | **1.21.0**。peer は `next >=15.5.29 <16 \|\| >=16.4.5`、`wrangler ^4.160.1` | npm |
| 本リポジトリの Next.js | 15.5.28 は**アダプタの対象から外れた**。2026-11 のセキュリティリリースの 15.5.29 に上げた（[#137](https://github.com/yasudaProduct/neko-plant/pull/137)。2026-12-14 に [#139](https://github.com/yasudaProduct/neko-plant/pull/139) で本番に出した） | 同上 |
| Workers 用の Prisma の生成物を使うビルド | **Turbopack が必要**（Next.js 15 では `next build --turbopack`）。webpack は Workers 用の生成物が読み込む `query_compiler_fast_bg.wasm?module` を扱えない | PoC（[P9](#prisma-の生成物について2026-12-11-に確認)）。OpenNext のドキュメントにも同じ記載 |
| Next.js 15 のサポート | セキュリティ修正は **2027-01-31 まで**（当初の 2026-10-21 から延長された） | [Support Policy](https://nextjs.org/support-policy) |

Cloudflare の制限値と料金は、2026-12-12 に公式ドキュメントで確かめました（[Phase 0 の結果](#phase-0-の結果2026-12-12)）。

**2026-12-13 の再確認**（Next.js 16 の調査）

| 項目 | 値 | 確認方法 |
| --- | --- | --- |
| Next.js の版 | `latest` は **16.5.1**（2026-12-07 公開）、`backport` は 15.5.29、`canary` は 16.6.0-canary.17 | npm dist-tags |
| セキュリティリリース | 2026-11 の分は 16.4.5（Active LTS）と 15.5.29（Maintenance LTS）に出た。**2026-12-15 に high 8 件のリリースが予告されていて、16.5 系に出る**。15.5 系に出るかは書かれていない（実際には 2026-12-15 に high 5 件・medium 3 件の修正として 16.5.2 と 15.5.31 が出た。1-5 は 16.5.2 にした） | Next.js のブログ |
| Next.js 16 と Workers 用の Prisma の生成物 | **Turbopack の不具合で、デプロイ用のファイルに node_modules 全体が入る**。Vercel にはデプロイできなくなる見込み（[P9](#prisma-の生成物について2026-12-11-に確認)） | PoC |
| Next.js 16 と今の Node.js 用の生成物 | 問題なし。ビルド・型チェック・Vitest・主要ページ・Server Action が動いた | 検証用のブランチ |

**判断: Next.js 16 には、移行の前に Vercel のまま上げる**（[1-5](#1-5-nextjs-16-に上げるd9)）。
Workers への移行（Phase 2〜4）が 2027-01-31 より前に終わる見込みは低く、移行の後に上げる計画のままだと、15 のままセキュリティ修正が出なくなる期間ができます。
16.5 系に上がっていれば、2026-12-15 の修正もすぐに当てられます。Vercel のビルドは今の Node.js 用の生成物のままなので、上の Turbopack の不具合は起きません。

## 2. Vercel 依存の棚卸し

コードと設定を洗い出した結果です。「対応」の列は、後述のどのフェーズで扱うかを示します。

| # | 箇所 | 現状 | Cloudflare での問題 / 扱い | 対応 |
| --- | --- | --- | --- | --- |
| D1 | `src/lib/prisma.ts` | モジュールスコープの `PrismaClient` シングルトン（Rust エンジン） | **Workers ではリクエストをまたいでソケットを使い回せない**。リクエストごとにクライアントを作り、driver adapter（`pg`）経由で Hyperdrive に繋ぐ必要がある | Phase 1・2 |
| D2 | `prisma/schema.prisma` の generator | 1-1 で Prisma 7 の `prisma-client` に変更済み。`runtime` は既定の `nodejs` | **今の生成物は Workers で動かない**（クエリコンパイラの Wasm を実行時にコンパイルするため）。**Workers 用のビルドのときだけ、Workers 用の生成物（`runtime = "cloudflare"`）に差し替える**と決めた。Vercel・開発・テストは今の Node.js 用の生成物のまま（[P9](#prisma-の生成物について2026-12-11-に確認)。2026-12-13 に案B から変更） | Phase 2（2-3） |
| D3 | `next/image`（15ファイル） | Vercel の画像最適化。`formats: avif/webp`、Supabase Storage を `remotePatterns` で許可 | Cloudflare Images の `IMAGES` バインディングに置き換える（コード変更なし、設定のみ）。**バインディングの応答は自動ではキャッシュされない**ので、同じ画像を毎回変換しないようにキャッシュの仕方を決める（P2・P8） | Phase 2 |
| D4 | キャッシュ | `unstable_cache`（Notion のお知らせ、1時間）、`sitemap.ts` の `revalidate = 3600`、`revalidatePath` 14箇所 | OpenNext のキャッシュ（R2 / D1 / キュー）を設定しないと、再検証が効かないか古いまま残る | Phase 2 |
| D5 | `src/lib/report-error.ts` | 1-3 で通知を `after()` に載せ替え済み（`after()` が使えないときはその場で送る） | Workers はレスポンス後に `waitUntil` へ渡していない処理を打ち切ることがある。OpenNext は Workers の `waitUntil` を Next.js に渡すので、`after()` のまま動く見込み。**V12 で確かめた**（cf. の Worker からの通知が届いた。[機能の確認の結果](#機能の確認の結果)） | 済み |
| D6 | `src/lib/notion.ts` | 1-4 で通信を標準の fetch に変更済み（`@notionhq/client` 2.3.0。fetch は関数で包んで渡す。[1-4](#1-4-notion-クライアントに標準の-fetch-を渡すd6)） | 通信には `node-fetch` を使わなくなったが、Notion クライアントが読み込み時に `require` する。**PoC で問題ないことを確かめた**（Worker の上で、読み込みも、包んだ fetch での送信も動いた） | 済み |
| D7 | `src/lib/supabase/middleware.ts` | `Buffer` と `crypto.randomUUID()` で CSP nonce を生成 | `nodejs_compat` で動く想定。**Phase 3 で確かめた**（すべての script タグに CSP と同じ nonce が付き、ブラウザでもアプリが原因の CSP 違反は出なかった。[機能の確認の結果](#機能の確認の結果)） | 済み |
| D8 | `next.config.ts` の `headers()` | HSTS などのセキュリティヘッダを全パスに付与 | **Workers の静的アセット（`/_next/static/*` や `public/`）は Worker を通らずに配信される**ため `headers()` が効かない。`public/_headers` で同じヘッダを付ける | Phase 2 |
| D9 | ビルド | `npm run vercel-build`（`prisma generate && next build`）。ビルドは webpack | `opennextjs-cloudflare build`。`postinstall` の `prisma generate` はそのまま使える。Workers 用の生成物は **Turbopack でないとビルドできない**（D2）。Next.js 16 では Turbopack が既定のビルドになるので、16 に上げれば Vercel のビルドも同じ Turbopack になる | Phase 1（1-5）・2 |
| D10 | デプロイ | Vercel の Git 連携（main → 本番、その他 → プレビュー） | Workers Builds（Cloudflare の Git 連携）に置き換える。2026-12-27 に繋いだ（[2-4](#2-4-デプロイ経路)） | Phase 2 |
| D11 | 環境変数 | Vercel のプロジェクト設定 | ビルド時の変数と実行時のシークレットに分けて登録する（[§5](#5-環境変数の置き場)） | Phase 2 |
| D12 | ログ | Vercel のログ（`reportError` の構造化 JSON） | Workers Logs（`observability.enabled`）と `wrangler tail` | Phase 2 |
| D13 | ドメイン | `neko-and-plant.com` は**既に Cloudflare のプロキシを通って** Vercel に届いている（2026-12-12 に本番のレスポンスヘッダーで確認。P4） | Workers のカスタムドメインに付け替える。今の DNS とプロキシの設定は P4 で確かめる | Phase 2・4 |
| D14 | 4.5MB 上限を前提にしたコメント・ドキュメント | `src/lib/const.ts`、`src/app/posts/new/PostFlow.tsx`、`storage.md`、`overview.md`、`CLAUDE.md` | Workers のリクエストボディ上限は Vercel より大きい。ただし直接アップロードの設計は残す（理由を「ボディ上限」から「Worker のメモリと処理時間」に書き換える） | Phase 5 |

**影響しないもの**: Supabase Auth / Storage へのブラウザからの直接アクセス、Google OAuth の設定（コールバックは Supabase 側の URL のため）、
GA4、`supabase-deploy.yml`（DB の反映経路）、pgTAP。Vercel Analytics や Speed Insights は使っていないので、置き換えるものはありません。

## 3. 移行後の構成

```
                         Cloudflare（neko-and-plant.com）
                        ┌──────────────────────────────────────────────┐
  ブラウザ ───────────▶ │ Static Assets（/_next/static, public/）       │
                        │        │ 該当なし                             │
                        │        ▼                                     │
                        │ Worker（OpenNext: middleware + Next.js）      │
                        │   ├─ IMAGES           next/image の最適化     │
                        │   ├─ R2               ISR / データキャッシュ   │
                        │   ├─ D1               タグキャッシュ(revalidatePath)
                        │   ├─ WORKER_SELF_REFERENCE  ISR の再検証キュー │
                        │   └─ HYPERDRIVE ──────┐                       │
                        └───────────────────────┼──────────────────────┘
                                                ▼ 接続プール
                                     Supabase PostgreSQL（Prisma の経路。RLS バイパスは今と同じ）

  ブラウザ ──────────▶ Supabase Auth / Storage（anon key。変更なし）
```

### バインディング

| バインディング | 種類 | 用途 |
| --- | --- | --- |
| `ASSETS` | Static Assets | ビルド成果物の静的ファイル |
| `HYPERDRIVE` | Hyperdrive | Prisma（`pg`）から Supabase への接続プール |
| `NEXT_INC_CACHE_R2_BUCKET` | R2 | `unstable_cache` と ISR（sitemap）の保存先 |
| `NEXT_TAG_CACHE_D1` | D1 | `revalidatePath` の無効化を記録するタグキャッシュ |
| `WORKER_SELF_REFERENCE` | Service（自分自身） | ISR の再検証リクエスト（メモリキュー）の送り先 |
| `IMAGES` | Cloudflare Images | `next/image` の変換 |

キャッシュの構成は、OpenNext が用意しているもののうち一番単純な「R2 + D1 タグキャッシュ + メモリキュー」にします。
このサイトは layout で `headers()` を呼んでいるのでほぼ全ページが動的レンダリングになり、キャッシュの対象は
**Notion のお知らせと sitemap に限られます**。Durable Objects を使うキューや、シャーディングしたタグキャッシュは、
アクセスが増えてから検討すれば十分です。

Worker は、アクセスを受けた拠点ではなく、Supabase の DB（東京）に一番近い拠点で動かします（`wrangler.jsonc` の `placement`。
Phase 3 の[速度と制限の確認](#速度と制限の確認)で決めた）。

## 4. フェーズ別の作業

### Phase 0: 事前確認と PoC（0.5〜1日）

> **結果: 2026-12-12 に PoC を行い、Go の条件をすべて満たしたので移行を進めます。** 結果は「[Phase 0 の結果](#phase-0-の結果2026-12-12)」に、
> Prisma の生成物の分け方（P9）は「[Prisma の生成物について](#prisma-の生成物について2026-12-11-に確認)」にまとめています。
> P9 は、翌日（2026-12-13）の Next.js 16 の調査で当初の案B が成り立たないと分かり、差し替え案に変えました。
> P4・P5 は、2026-12-26 にダッシュボードで確かめました（下の表）。P3 のプランと月額は、まだ確かめていません。

本番には何も変更を加えません。結果次第で、移行するかどうかをここで判断します。

**確認すること**

| # | 項目 | なぜ見るか |
| --- | --- | --- |
| P1 | Cloudflare の Workers の制限値（スクリプトサイズ、CPU時間、メモリ、リクエストボディ、同時に開ける外向きの接続数）を公式ドキュメントで確認する | 無料プランは CPU 時間とスクリプトサイズが小さく、Next.js の SSR は収まらない見込み。**Workers Paid が前提**になるかを確定する。接続数は Phase 2-3 で DB のプールの大きさ（`max`）を決めるのに使う |
| P2 | Cloudflare Images の料金と無料枠 | `next/image` の変換数に応じて課金される |
| P3 | Vercel の現在のプラン、月額、Function のリージョン設定 | `vercel.json` が無いため、リージョンはプロジェクト設定で決まっている。既定の `iad1`（米国東部）のままなら、移行で日本からの応答が大きく速くなる可能性がある |
| P4 | `neko-and-plant.com` の DNS をどこで管理しているか、レコードの一覧（`www`、MX、TXT の有無） | DNS 移管の手順と、移すべきレコードが決まる |
| P5 | Supabase のリージョン、接続方式（直接接続が IPv6 のみか、IPv4 アドオンの有無）、Network Restrictions の設定 | Hyperdrive からどの接続文字列で繋ぐかが決まる。Network Restrictions が有効だと Hyperdrive から繋がらない |
| P6 | 主要ページの現在の TTFB（`/`、`/plants`、`/plants/[id]`、`/posts/[id]`） | 移行後と比べる基準値 |
| P7 | Prisma 8 系の状況。7.10.1 に固定したままでよいか | 8 の正式版が出ていれば、Phase 1-1 で上げる先が変わる。**2026-12-06 に確認済み**: 8 は RC のみで、ORM の操作方法も変わるため 7.10.1 で進める（[§1 の再確認](#調査時点の前提2026-10-24)） |
| P8 | アプリ用の縮小画像に Cloudflare の画像変換を使えるか | Supabase の画像変換は Pro プラン以上が必要。Supabase Storage の公開 URL を元画像にして、料金（P2 と同じ課金体系か）、変換を自分の Storage の画像だけに限れるか（任意の URL を変換させない）、キャッシュの効き方を確かめる。結果は [api-plan.md](./api-plan.md#4-画像) に反映する |
| P9 | Prisma の生成物を、Workers と Node.js でどう分けるか | 1-1 で入れた今の生成物は Workers で動かない。下の「[Prisma の生成物について](#prisma-の生成物について2026-12-11-に確認)」 |

**PoC（使い捨てのブランチで行う）**

1. `npx opennextjs-cloudflare migrate` で雛形を作る。`wrangler.jsonc`、`open-next.config.ts`、`.dev.vars`、`public/_headers`、
   `package.json` のスクリプト（`preview` / `deploy` / `upload` / `cf-typegen`）、`.gitignore`、`next.config.ts` への追記が生成される
2. develop（Phase 1-1 の Prisma 7 が入っている）を土台にして、`opennextjs-cloudflare build` を通す。**P9 の生成物の分け方もここで決める**
3. **Worker のサイズ（圧縮後）を測り、P1 の上限に収まるか確認する**。収まらなければ、何が大きいかを調べるところから始める
   （Prisma のクエリコンパイラだけで gzip 約 1.1MB ある。P9）
4. Hyperdrive をローカルの Supabase（`localConnectionString`）に向けて `opennextjs-cloudflare preview` を起動し、トップ・植物詳細・投稿詳細が表示されるか見る。
   `/news` も開き、Notion クライアントが読み込む `node-fetch` でエラーにならないかを見る（D6）
5. 1つのリクエストの中で、middleware・RSC・Server Action をまたいで `getCloudflareContext().ctx` が同じオブジェクトになるかを確かめる
   （Phase 2-3 の `getPrisma()` がこれを前提にしている）

**判断基準（Go / No-Go）**

- Worker のサイズが Workers Paid の上限に収まる
- `preview` で主要ページが表示できる（どれも DB を読むので、P9 の生成物が Worker の上で動くことの確認にもなる）
- 月額費用（Workers Paid + Images の見込み）が許容範囲にある

#### Phase 0 の結果（2026-12-12）

PoC は、Next.js 15.5.29（[#137](https://github.com/yasudaProduct/neko-plant/pull/137)）の上で `@opennextjs/cloudflare` 1.21.0 と `wrangler` 4.173.1 を使い、
使い捨てのブランチで行いました。Hyperdrive の接続先はローカルの Supabase です。制限値と料金は、同じ日に Cloudflare の公式ドキュメントで確かめました。

**判断: Go。** Worker のサイズは上限に十分収まり、`preview` で主要ページが表示でき、月額は Workers Paid の $5 に収まる見込みです。

| # | 結果 |
| --- | --- |
| P1 | **Workers Paid が必要**。無料プランは CPU 時間が1リクエスト 10 ms までで、SSR は収まらない。Worker のサイズの上限は、2026-09 に圧縮後の上限（無料 3 MB / 有料 10 MB）が無くなり、**非圧縮の 64 MiB だけ**になった。グローバルスコープの実行（起動）は **1 秒以内**、メモリは 128 MB、CPU 時間は有料プランで既定 30 秒（最大 5 分）。応答ヘッダーを待っている外向きの接続は**同時に 6 本まで**（DB へのソケットも、接続を確立している間は数える）。リクエストボディの上限は Workers ではなくゾーンのプランで決まり、Free / Pro で 100 MB |
| P2 | Workers Paid は月 $5 で、1,000 万リクエストと CPU 時間 3,000 万ミリ秒を含む。静的アセットへのリクエストは無料。Images は**ユニークな変換が月 5,000 件まで無料**で、超えると 1,000 件ごとに $0.50（Images Paid）。元画像と変換パラメータの組み合わせを月に1回と数え、`format` と `quality` の違いは数えない。無料のまま 5,000 件を超えると、新しい変換はエラー（9422）になる。Hyperdrive は無料プランでも使え（1日 10 万クエリまで）、有料プランではクエリ数の上限も追加料金もない |
| P3 | **Vercel の Function は既に東京（`hnd1`）で動いている**（本番の `x-vercel-id` ヘッダーで確認）。上の表の「`iad1` のままなら移行で速くなる」は当てはまらない。プランと月額はダッシュボードで確かめる |
| P4 | **`neko-and-plant.com` は既に Cloudflare のプロキシを通っている**（`cf-ray` ヘッダーがあり、名前が Cloudflare のアドレスに解決される）。2026-12-26 にダッシュボードで確かめた: ゾーンは Cloudflare で有効（ネームサーバーは移してある）。ルートの A レコード（Vercel の `76.76.21.21`）はプロキシを通している。ほかのレコードは Email Routing のもの（MX・SPF と、DKIM の TXT `cf2024-1._domainkey`）と Google の所有権確認の TXT だけで、`www` と `cf` は無い。SSL/TLS は Full (strict)（自動モード）、Always Use HTTPS は無効。Rocket Loader は無効、Email Obfuscation と Web Analytics の自動挿入は有効で、Web Analytics が差し込むスクリプトには CSP と同じ nonce が付いていた。[Phase 2-1](#2-1-アカウントと-dns) と [Phase 4](#phase-4-本番の切替05日--監視) の事前の項目を書き直した |
| P5 | 2026-12-26 にダッシュボードで確かめた: リージョンは `ap-northeast-1`（東京）、プランは Free、コンピュートは Nano（直接接続の上限 60、Supavisor のプール 15）、IPv4 アドオンなし、Network Restrictions なし。Cloudflare の Supabase 向けの手順が勧める **Direct connection**（IPv6 だけ）の接続文字列で Hyperdrive を作成でき、作成時の接続確認も通った（Hyperdrive は IPv6 の接続先に繋がる）。接続先は直接接続に決めた（[2-2](#2-2-リソースの作成)） |
| P6 | 下の表。この調査環境は米国にあり（Cloudflare の `ORD`、Vercel のエッジは `cle1`）、東京の Function まで往復しているので、**日本からの値ではない**。日本からの値は、Phase 3 で本番と cf. を交互に測って取った（[速度と制限の確認](#速度と制限の確認)） |
| P7 | 2026-12-06 に確認済み（7.10.1 で進める） |
| P8 | **使える**。Cloudflare の外にある画像（Supabase Storage の公開 URL）も変換でき、料金は P2 と同じ数え方。ただし、変換元を絞る許可リストは `/cdn-cgi/image/` の URL にしか効かない。詳しくは [api-plan.md の §4](./api-plan.md#4-画像) |
| P9 | **Workers 用のビルドのときだけ、Workers 用の生成物に差し替える**と決めた。この日はアプリ全体で Workers 用の生成物を使う案B に決めたが、翌日に Next.js 16 では成り立たないと分かって変えた。「[Prisma の生成物について](#prisma-の生成物について2026-12-11-に確認)」 |

**P6: 本番の TTFB**（2026-12-12、米国から。各ページ7回の中央値と、最小〜最大）

| ページ | TTFB |
| --- | --- |
| `/` | 696 ms（441〜880） |
| `/plants` | 486 ms（450〜665） |
| `/plants/27` | 536 ms（384〜704） |
| `/posts/15` | 469 ms（406〜566） |

**PoC の手順ごとの結果**

| 手順 | 結果 |
| --- | --- |
| 1. 雛形 | `opennextjs-cloudflare migrate` で、上に書いたファイルがそのまま生成された。途中で Cloudflare へのログインを求められ、ログインしないと R2 のキャッシュの作成は飛ばされる（キャッシュは Phase 2 で設定する） |
| 2. ビルド | `opennextjs-cloudflare build` が通った。Next.js のビルドは `next build --turbopack` にする必要がある |
| 3. サイズ | 非圧縮 **14.9 MiB**（gzip 3.5 MiB）。内訳は `worker.js` が 11.7 MiB、クエリコンパイラの Wasm が 3.3 MiB で、上限の 64 MiB に十分収まる。起動の CPU 時間はローカルの `wrangler check startup` で約 280 ms（3回）。本番での値は、デプロイ時に Wrangler が出す `startup_time_ms` で確かめる |
| 4. 表示 | `/api/health`・`/`・`/plants`・`/plants/[id]`・`/posts/[id]`・プロフィール・`/zukan`・`/news`・`/sitemap.xml` がすべて 200。Server Action（`searchPlantName`）も DB から結果を返した。`/news` では、Notion クライアントの読み込みも、包んだ fetch での送信も動いた（D6。この環境からは外に出られないので、Notion との実際の通信は V6 で確かめる） |
| 5. ctx | middleware・ページの描画・Server Action のどれでも、1リクエストの中で `getCloudflareContext().ctx` は同じオブジェクトだった。ctx をキーにすると、Prisma のクライアントはリクエストごとに1つだけ作られた |

ほかに分かったこと:

- **Cloudflare は、新しく作る Next.js アプリには OpenNext ではなく vinext を勧めるようになった**（Cloudflare の OpenNext のガイド、2026-10-12 更新）。
  vinext は Next.js の API を Vite の上で実装し直したもので、まだ beta。既存の OpenNext のアプリも「互換性が許すなら vinext に移る」よう書かれている。
  本書は PoC で動いた OpenNext のまま進め、vinext は移行が終わってから評価する
- Node.js ランタイムの middleware は、OpenNext ではまだ使えない（「今回やらないこと」のとおり、Edge の middleware のまま移す）
- Workers Logs の保持期間は **7日**。有料プランでは取り込み 50 GB と保存 10 GB-月を含み、このサイトの量なら追加料金はかからない見込み
- キャッシュを設定しない雛形のままだと、ISR のページ（`/sitemap.xml`）はリクエストのたびに生成された。キャッシュは Phase 2-3 で設定する（D4）

#### Prisma の生成物について（2026-12-11 に確認）

1-1 で入れた生成物（generator の `runtime` は既定の `nodejs`）は、Prisma のクエリコンパイラ（Wasm）を
**base64 の文字列から実行時にコンパイル**します（`new WebAssembly.Module(bytes)`）。Workers はこれを禁止しているため、
**今の生成物のままでは、Worker の上で最初のクエリが失敗します**。ビルドが通っても気づけないので、PoC で必ず確かめます。

| 確かめたこと | 結果 | 方法 |
| --- | --- | --- |
| Workers で Wasm を実行時にコンパイルできるか | **できない**。`Wasm code generation disallowed by embedder` になる | ローカルの workerd（2026-12-09 版）で `new WebAssembly.Module(bytes)` と `WebAssembly.compile(bytes)` を実行 |
| `runtime = "workerd"` で生成した場合 | Wasm のファイルが生成先にコピーされ、`import("./query_compiler_fast_bg.wasm?module")` で読み込む形になる。これは Workers で使える形 | 同じスキーマを `runtime = "workerd"` で別の場所に生成して、生成されたコードを読む |
| `runtime = "workerd"` の生成物を Node.js で使えるか | **使えない**。最初のクエリで `The loaded wasm module was unexpectedly undefined or null once loaded` になる | tsx からクエリを実行 |
| OpenNext は `.wasm?module` をどう扱うか | wrangler に同梱を任せる（`wrangler-external` プラグイン） | `@opennextjs/cloudflare` 1.20.20 のコード |
| Next.js の webpack は `.wasm?module` をどう扱うか | 読み込むためのルールは **Edge 向けのビルドにしかない**。OpenNext が使う Node.js 向けのビルドでは、この import をビルドの後まで残す設定が要る見込み | `next` 15.5.28 の `webpack-config.js` |
| Wasm の大きさ | 既定（`compilerBuild = "fast"`）で 3.4MB、gzip で約 1.1MB。generator の `compilerBuild = "small"` にすると約半分になる見込み（パッケージ内の base64 版の大きさからの概算） | 生成物とパッケージ内のファイル |

Node.js で動かす場面（`next dev`、Vitest、E2E のシードと Playwright、`next build` 中の sitemap の事前生成）は移行後も残るので、
**Node.js 用と Workers 用の2つの生成物が要ります**。分け方の候補は次の2つで、PoC で選びます。

- **generator を2つ書き**（`runtime` が `nodejs` と `workerd`）、`getPrisma()` が実行環境で選ぶ。
  Worker のバンドルに使わない方（base64 版の約 4.6MB の JS）が入ってサイズを押し上げないかを確かめる
- **ビルドの種類で読み込む先を差し替える**（`opennextjs-cloudflare build` のときだけ `workerd` 版を使う）。
  この場合、そのビルド中の sitemap の事前生成は Node.js で動くので DB の取得に失敗する。sitemap は取得に失敗しても静的なページだけで返す作りなので、実行時の再生成で埋まるかを確かめる

API の Worker も同じ生成物の問題を抱えるので、ここで決めた形を [api-plan.md](./api-plan.md) の A5（生成物の置き場）の判断材料にします。

**PoC で確かめたこと（2026-12-12）**

| 確かめたこと | 結果 |
| --- | --- |
| `runtime = "cloudflare"`（`workerd` の別名）の生成物を **Turbopack でビルドした**とき、Node.js で動くか | **動く**。Turbopack が Wasm をファイルとして同梱し、Node.js ではそれを読み込んでコンパイルする。`next build` 中の sitemap の事前生成（DB から 26 件）、`next start`（主要ページと Server Action）、`next dev`、Vitest（141 件）がすべて通った。上の表の「Node.js で使えない」は、tsx から直接読み込んだときの結果 |
| 同じ生成物を **webpack**（今の Vercel の `next build`）でビルドできるか | **できない**。`query_compiler_fast_bg.wasm?module` で `Module parse failed` になる |
| tsx から直接読み込めるか | **使えない**（上の表と同じエラー）。`scripts/e2e-seed.ts` と `e2e/plant-page.test.ts` が該当する |
| generator を2つ書く案で、Worker が大きくなるか | **大きくなる**。非圧縮 20.0 MiB / gzip 5.2 MiB（1つの場合は 14.9 MiB / 3.5 MiB）。使わない方の Node.js 用の生成物（base64 版の Wasm）も Worker に入る |
| 2つの生成物で、エラーのクラスが同じか | **同じ**。どちらも `@prisma/client-runtime-utils` のクラスを使うので、`plant-action.ts` の `instanceof Prisma.PrismaClientKnownRequestError` は、どちらの生成物から投げられても効く |

**2026-12-12 の判断（のちに変更）**: アプリ全体で Workers 用の生成物を1つだけ使う**案B** に決めました。
Worker が gzip で 1.7 MiB 小さく、実行環境で切り替える処理も要らないためです。当初の2つ目の候補（ビルドの種類で読み込む先を差し替える）で
心配していた「ビルド中の sitemap の事前生成が失敗する」は、Turbopack でビルドすれば起きないと分かりましたが、案B のほうが単純なので選びませんでした。
Vercel のビルドを Turbopack にして、Vercel の本番で Workers 用の生成物を先に動かしてから移る計画でした。

**Next.js 16 で分かったこと（2026-12-13）**

Next.js 16.3 で、Turbopack が Wasm を読み込む処理（`[turbopack-wasm]/node/loadWasm.ts`）が、アプリのコードと一緒にバンドルされるようになりました
（OpenNext のコードのコメントに記載）。この処理はファイルを `resolve(__turbopack_runtime_root__, chunkPath)` で開くため、
Turbopack のファイルの追跡が「node_modules のどのファイルも読みうる」と判断し、node_modules 全体を取り込みます
（ビルドでは「`The file pattern ... matches 74916 files`」という警告が出る）。この追跡の結果（`.nft.json`）は、Vercel と OpenNext が
デプロイに含めるファイルを決めるのに使います。**Wasm を読み込む Workers 用の生成物を使ったときだけ起きます。**

| 組み合わせ | 1ページの `.nft.json` | Worker |
| --- | --- | --- |
| Next.js 15.5.29 + Workers 用の生成物（案B） | 起きない | 非圧縮 14.9 MiB |
| Next.js 16.5.1 + 今の Node.js 用の生成物 | 227 ファイル | （Workers では動かない） |
| Next.js 16.5.1 + Workers 用の生成物（案B） | **37,523 ファイル、約 1.5 GB** | **非圧縮 58.2 MiB**（上限 64 MiB）/ gzip 18.8 MiB |
| Next.js 16.6.0-canary.17 + Workers 用の生成物 | 38,000 ファイル（直っていない） | 測っていない |

- **Vercel**: Function の上限（非圧縮 250 MB）を大きく超えるので、デプロイできない見込み（Vercel では試していない。試すには検証用のブランチを push する必要があるため）
- **Workers**: OpenNext は、追跡に入った `.wasm` をすべて Worker に入れる（`loadWasmChunk`）。そのため pglite（8.3 MB）など 25 個の Wasm が入る。
  また、追跡に入った `@vercel/og` を見て「OG 画像を使っている」と判断し、そのライブラリと Wasm も入れる
- 16.3 以降は同じ作りなので、OpenNext の対象の 16 系（16.4.5 以上）はすべて該当する見込み（確かめたのは 16.5.1 と 16.6.0-canary.17）。
  Next.js への同じ不具合の報告は見つからなかった（2026-12-13 に検索）

Next.js 15 のセキュリティ修正は 2027-01-31 で終わり、移行の前に Vercel のまま 16 に上げることにしたので（[§1 の再確認](#調査時点の前提2026-10-24)）、
**案B は成り立たなくなりました**。

**回避策を試した結果**（2026-12-13、Next.js 16.5.1）

| 試したこと | 結果 |
| --- | --- |
| `next.config.ts` の `outputFileTracingExcludes` で、`node_modules/**/*.wasm` と `node_modules/next/dist/compiled/@vercel/og/**` を追跡から外す | Worker は非圧縮 13.2 MiB / gzip 3.2 MiB（Next.js 15 のときより小さい）。`preview` で主要ページ・`/news`・`/sitemap.xml`・`/api/health` の9つの URL が 200 を返し（sitemap は DB から 26 件）、Server Action も動いた。起動の CPU 時間はローカルで約 280 ms。**ただし `.nft.json` は約 1.5 GB のままで、Vercel の問題は解決しない** |
| 上に加えて、**Workers 用のビルドのときだけ** `turbopack.resolveAlias` で `@/generated/prisma/client` を Workers 用の生成物に向ける（Vercel 向けのビルドは今の Node.js 用のまま） | Vercel 向けのビルドは1ページ 227 ファイルで、警告も出ない。Workers 向けは非圧縮 13.2 MiB / gzip 3.2 MiB で、同じ9つの URL と Server Action がすべて動いた。なお `src/lib/prisma.ts` の相対パスの import（`../generated/prisma/client`）には別名が効かず、Node.js 用の生成物も Worker に入った（18.2 MiB）。`@/` に書き換えると入らなくなった |

**判断（2026-12-13）: Workers 用のビルドのときだけ、Workers 用の生成物に差し替える。** generator は次の2つにします。

| generator | `runtime` | 出力先 | 使う場所 |
| --- | --- | --- | --- |
| `client` | `nodejs`（今と同じ） | `src/generated/prisma`（今と同じ） | Vercel、`next dev`、Vitest、E2E（シードと Playwright を含む） |
| Workers 用 | `cloudflare` | 別の場所（例: `src/generated/prisma-workers`） | Workers 用のビルド（`opennextjs-cloudflare build`）だけ。`next.config.ts` の別名で差し替える |

理由:

- **生成物は、動く環境に合ったものを使うのが筋。** Prisma の `runtime` は、生成物を動かす環境を指定する設定です。
  Workers 用の生成物を Node.js（Vercel・`next dev`）で動かすのは Prisma が想定した使い方ではなく、案B は Turbopack の内部の作り
  （Wasm をファイルとして同梱し、Node.js で読み込む処理）にたまたま乗っていただけでした。16.3 でその作りが変わって壊れたのは、その危うさの表れです
- **どの生成物を使うかは、アプリの入口の1か所で決める。** core（[1-2](#1-2-srccore-を作りserver-actions-の中身を移すd1)）は db を引数で受け取るので、
  どの生成物から作られたかを知りません。差し替えは、入口（`src/lib/prisma.ts`）で「動く環境に合った db を作る」ことをビルド時に決めるだけで、core の設計と一致します。
  Vercel をやめた後は、本番は Workers 用だけになり、Node.js 用は開発とテストだけに残ります。API の Worker は Workers 用の生成物だけを使えば済みます
- **generator を2つ書いて実行時に選ぶ案より良い。** 使わない方の生成物が Worker に入らず、起動時間に響かない
- Next.js 15 に留まる案（2027-01-31 でセキュリティ修正が終わる）と、Next.js の修正を待つ案（いつ直るか分からない）は選ばない

弱点と、一緒に行うこと:

- 本番（Workers 用の生成物）と CI（Node.js 用）で中身が違う。ただ案B でも CI は Node.js の上で動かしていて、本番の workerd とは別物でした。
  どちらの案でも、**CI で OpenNext のビルドを workerd の上で動かして確かめる**べきなので、Phase 3 の「[CI への追加](#ci-への追加)」で入れます
- 追跡の除外は Workers 用のビルドだけに限り、理由と元の不具合をコードのコメントに書く。Next.js に報告し、直ったら外す。
  サーバー側で Wasm のパッケージや OG 画像を使い始めるときは見直す（今は使っていないことを確かめた）
- **Worker の大きさを CI で確かめる。** 今回は手で測って気づいたので、同じことが起きたら CI で止まるようにする（「CI への追加」。2026-12-28 に 2-3 で入れた）

差し替えは Workers 用のビルドにしか影響しないので、当初 Phase 1 に置いた「1-6. アプリの Prisma の生成物を Workers 用にする」は、
Phase 2 の [2-3](#2-3-リポジトリへの追加) に移しました。Vercel で先に確かめる意味もなくなりました。

### Phase 1: Vercel のまま入れる「両対応」の変更（5〜9日、PR を分ける）

すべて **Vercel 上でも動く変更**です。1つずつ本番に出して、問題がないことを確認してから次へ進みます。

1-1 を最初に行います。1-2 は core の型が Prisma 7 の生成物に依存するので 1-1 の後にし、変更が大きいのでドメインごとに PR を分けます。
1-3 と 1-4 は小さく独立しているので、どこで入れてもかまいません。
1-5（Next.js 16 への更新）は、Phase 0 の PoC と Next.js 16 の調査の結果で足したものです。Next.js 15 のセキュリティ修正が 2027-01-31 で終わるので、1-2 より先に行います。
当初ここにあった 1-6（アプリの Prisma の生成物を Workers 用にする）は、Workers 用のビルドだけの変更になったので Phase 2 の [2-3](#2-3-リポジトリへの追加) に移しました（[P9](#prisma-の生成物について2026-12-11-に確認)）。

> **進み具合: Phase 1 の変更はすべて本番に出しました（2026-12-22）。** 次は Phase 2（Cloudflare 側の環境構築）です。
>
> 1-1・1-3・1-4 は [#136](https://github.com/yasudaProduct/neko-plant/pull/136) で本番に出しました（2026-12-12）。
> Next.js の 15.5.29 への更新は [#137](https://github.com/yasudaProduct/neko-plant/pull/137) で develop にマージし、[#139](https://github.com/yasudaProduct/neko-plant/pull/139) で本番に出しました（2026-12-14）。
> 1-5（Next.js 16.5.2 への更新）は [#140](https://github.com/yasudaProduct/neko-plant/pull/140) で develop にマージし、[#141](https://github.com/yasudaProduct/neko-plant/pull/141) で本番に出しました（2026-12-18）。
> 1-2 は、1-2a（`src/core/` の土台と猫種の一覧）を [#143](https://github.com/yasudaProduct/neko-plant/pull/143) で develop にマージし、[#144](https://github.com/yasudaProduct/neko-plant/pull/144) で本番に出しました（2026-12-19）。
> 1-2b の1つ目（投稿の読み取りと共存実績の集計）は [#145](https://github.com/yasudaProduct/neko-plant/pull/145) で develop にマージし、[#148](https://github.com/yasudaProduct/neko-plant/pull/148) で本番に出しました（2026-12-19）。
> 1-2b の2つ目（投稿の作成・削除・いいね）は [#147](https://github.com/yasudaProduct/neko-plant/pull/147) で develop にマージし、[#150](https://github.com/yasudaProduct/neko-plant/pull/150) で本番に出しました（2026-12-20）。
> 1-2c から 1-2e までの進み具合は、[1-2](#1-2-srccore-を作りserver-actions-の中身を移すd1) の節に書いています。

#### 1-1. Prisma 7 + driver adapter へ更新（D2）

> **結果: [#131](https://github.com/yasudaProduct/neko-plant/pull/131) で develop にマージしました（2026-12-11）。**
> 今の構成は [database.md の「Prisma の構成」](../04-operations/database.md#prisma-の構成) が正です。
> 下の箇条書きは当初の計画で、やってみて変えたところは「計画から変えたこと」の表にまとめています。

- `prisma@7.10.1` / `@prisma/client@7.10.1` / `@prisma/adapter-pg@7.10.1` / `pg` を導入する（**バージョンは明示する**。`latest` は RC を指している）。
  Prisma の3つは `^` を付けずに同じ版に固定する（P7）
- `schema.prisma` の generator を Prisma 7 の推奨構成にする。`binaryTargets` は削除し、`multiSchema` は正式機能になったので `previewFeatures` から外す
- 接続文字列は `prisma.config.ts` に移す（Prisma 7 は CLI が `.env` を自動で読み込まない。`db:pull` は `dotenv -e .env.local --` を挟んでいるのでそのまま使える）
- 新しい generator は出力先の指定が必須になり、`import { Prisma } from "@prisma/client"`（6箇所）の import 先が変わる。生成物は `.gitignore` に入れる
- `DATABASE_URL` の `?pgbouncer=true` は Prisma の Rust エンジン向けのパラメータで、`pg` では意味を持たない。Supavisor のトランザクションモード（6543）に `pg` で繋いで、`$transaction`（`post-action.ts`）と `$queryRaw` が動くかを確認する

> **`schema.prisma` の手編集について**: CLAUDE.md の「`schema.prisma` は手で編集しない」はモデル定義の話です。
> `generator` / `datasource` ブロックは `prisma db pull` で上書きされないため、手で管理するしかありません。
> この例外は [database.md](../04-operations/database.md#prisma-の構成) に書き足しました。

**確認**: `npm test`、`npm run e2e`、`npm run db:pull` で差分が出ないこと、Vercel のプレビューで投稿・いいね・削除が通ること。
`scripts/e2e-seed.ts` と `e2e/plant-page.test.ts` も `src/lib/prisma.ts` を使うので、シードと E2E が通れば Node.js 直実行（tsx / Playwright）の経路も確認できる。

**計画から変えたこと**

| 項目 | 計画 | 実際 |
| --- | --- | --- |
| `pg` | 直接導入する | 入れていない。`@prisma/adapter-pg` の依存として入り（8.23.1）、アプリからは直接 import しないため |
| generator | Prisma 7 の推奨構成 | `prisma-client` に `output` と **`moduleFormat = "cjs"`** を指定した。ESM のままだと、Playwright が `src/lib/prisma.ts` を読み込むときに失敗する。`runtime` は既定の `nodejs` のままで、この生成物は Workers では動かない（[P9](#prisma-の生成物について2026-12-11-に確認)） |
| import 先 | `@prisma/client` から変わる | `@/generated/prisma/client`。`src/lib/prisma.ts` だけは tsx と Playwright からも読まれるので相対パスで書いた |
| DB への接続 | 接続文字列を adapter に渡すだけ | node-postgres は接続文字列の読み方と既定値が Prisma 6 と違う（`sslmode` が無いと暗号化しない、`connect_timeout` を読まずに無制限に待つ、など）。`src/lib/pg-pool-options.ts` の `pgPoolOptions()` で Prisma 6 と同じ動きに揃えた |
| `?pgbouncer=true` | `pg` では意味を持たない | そのとおり読まれない。adapter-pg は名前の無いプリペアドステートメントを使うので、Supavisor のトランザクションモードでもそのまま使える見込み。本番の Supavisor（6543）経由の動作は CI では確かめられないので、本番に出したあとに確認する |
| `npm audit` | 想定していなかった | `@prisma/client` が `prisma` を任意の peer に持つため、CLI の依存も本番の依存として監査される。`effect`（high）を `overrides` で、`cross-spawn`（critical）をロックファイルの更新で解消した（[deployment.md](../04-operations/deployment.md#security-ジョブが落ちたとき)） |

**確認の結果**: CI のユニットテスト（134件）、E2E（62件。シードも Prisma 7 経由で DB に書き込む）、pgTAP（162件）がすべて通った。
本番に出したら、`/api/health` が 200 を返すこと、ログイン・投稿・いいね・削除、既存と同じ名前の植物の追加（一意制約のエラーの扱い）を確かめる。

#### 1-2. `src/core/` を作り、Server Actions の中身を移す（D1）

> **進み具合: 1-2a〜1-2e をすべて本番に出しました（2026-12-22 に完了）。**
> 1-2a は [#143](https://github.com/yasudaProduct/neko-plant/pull/143) で develop にマージし、[#144](https://github.com/yasudaProduct/neko-plant/pull/144) で本番に出しました（2026-12-19）。
> 1-2b の1つ目（投稿の読み取り）は [#145](https://github.com/yasudaProduct/neko-plant/pull/145) で develop にマージし、[#148](https://github.com/yasudaProduct/neko-plant/pull/148) で本番に出しました（2026-12-19）。
> 2つ目（投稿の作成・削除・いいね）は [#147](https://github.com/yasudaProduct/neko-plant/pull/147) で develop にマージし、[#150](https://github.com/yasudaProduct/neko-plant/pull/150) で本番に出しました（2026-12-20）。
> 1-2c の1つ目（植物の読み書きと植物名の正規化）は [#152](https://github.com/yasudaProduct/neko-plant/pull/152) で develop にマージし、[#153](https://github.com/yasudaProduct/neko-plant/pull/153) で本番に出しました（2026-12-20）。
> 2つ目（AI 判定の回数の上限・判定の記録・既存の植物との突き合わせ）は [#154](https://github.com/yasudaProduct/neko-plant/pull/154) で develop にマージし、[#155](https://github.com/yasudaProduct/neko-plant/pull/155) で本番に出しました（2026-12-20）。
> 1-2d の1つ目（ユーザーと猫の読み取り）は [#156](https://github.com/yasudaProduct/neko-plant/pull/156) で develop にマージし、[#157](https://github.com/yasudaProduct/neko-plant/pull/157) で本番に出しました（2026-12-20）。
> 2つ目（プロフィールの更新・プロフィール画像の変更・猫の追加・編集・削除と、退会で消す画像の収集）は [#158](https://github.com/yasudaProduct/neko-plant/pull/158) で develop にマージし、[#159](https://github.com/yasudaProduct/neko-plant/pull/159) で本番に出しました（2026-12-20）。
> 1-2e（管理画面と、sitemap・`/api/health` に残っていた Prisma の直接呼び出し）は [#160](https://github.com/yasudaProduct/neko-plant/pull/160) で develop にマージし、[#161](https://github.com/yasudaProduct/neko-plant/pull/161) で本番に出しました（2026-12-22）。
> [#161](https://github.com/yasudaProduct/neko-plant/pull/161) には、develop の CI の `security` ジョブを落としていた `mysql2` の脆弱性（Prisma の CLI が使うもので、本番の実行時には載らない）を
> `overrides` で直した [#162](https://github.com/yasudaProduct/neko-plant/pull/162) も入っています（[deployment.md](../04-operations/deployment.md#security-ジョブが落ちたとき)）。
> 1-2a の本番では、`/api/health` が 200 を返すこと、投稿の検索（`/plants?tab=posts`）の猫種の選択肢が 49 件すべて名前の順に出て、
> ID と名前だけを含むことを確かめました。ログインが要る猫の登録（`/settings/cats`）と投稿（`/posts/new`）の選択肢は、未ログインでは開けないので確かめていません。
> 1-2b の1つ目の本番では、フィード（`/`）、投稿の検索（検索語と猫種）、植物ページ、投稿の詳細、プロフィールが 200 を返し、写真の公開 URL と共存実績の猫の数が出ることを確かめました。
> ID として正しくない値は、`/posts/15.5` と `/posts/2147483648` が 404 に、猫種 `1.5` の投稿の検索が 0 件になりました（前は、小数は切り捨てた ID の投稿を出し、範囲外の値は DB の例外になっていました）。
> 写真そのものは、確かめた環境から Storage に接続できなかったので開いていません。ログインが要る画面も確かめていません。
> 1-2b の2つ目の本番では、ログインなしで見られる画面が今までどおり出ることを確かめたうえで、ログインして投稿の作成・いいねと取り消し・自分の投稿の削除を操作し、問題がないことを確かめました。
> 1-2c の本番では、どちらの後にも、`/api/health`、フィード、植物の一覧（並べ替えと絞り込み）、図鑑、植物の名前での検索、植物ページが 200 を返すことを確かめました。
> 植物ページの ID として正しくない値は、`/plants/1.5` と `/plants/2147483648` が、前の 500 エラーから 404 になりました（`9007199254740993`・`0`・`-1`・`abc` も 404）。
> 2つ目の後は、未ログインで投稿画面（`/posts/new`）を開くとログイン画面に移ることも確かめました。
> ログインが要る操作（植物の登録、管理者による植物の編集、投稿画面の AI 判定）の確認の結果は、まだ記録していません。
> 1-2d の1つ目の本番では、ログインなしで 40 項目を確かめました。`/api/health`、フィード、植物の一覧・図鑑・お知らせ、植物ページ（編集の導線は出ない）が 200 を返すこと。
> ユーザーのプロフィールが 200 を返し、プロフィールの集計（投稿・猫・植物の数）がページの内容と合い、植物コレクションと写真（画像の最適化を通したもの）が出ること。
> ページに送る猫の情報に性別・誕生日・年齢と `auth_id` が含まれず、猫種は ID と名前だけであること。編集の導線が出ないこと。ユーザーIDの大文字違いと、無いユーザーIDが 404 になること。
> 設定・投稿・管理画面がログイン画面に、植物の編集がトップに移ること。
> マージから本番の反映までが短く、反映の前の本番を記録できなかったので、前後の比較はしていません。ログインが要る画面の確認の結果は、まだ記録していません。
> 1-2d の2つ目の本番では、ログインなしで 41 項目を確かめました。1つ目と同じ項目にログイン画面（`/signin`）を足したもので、結果も1つ目と同じでした。
> 2つ目で変わったのはログインが要る書き込み（プロフィール・猫・退会）なので、新しい動きそのものはログインなしでは確かめられません。ログインが要る確認の結果は、まだ記録していません。
> 1-2e の本番では、ログインなしで 44 項目を確かめました。1-2d の2つ目の 41 項目に、`/api/health` の中身と、`/sitemap.xml` が XML を返して URL が並ぶことを足したものです。
> 今回は反映の前の本番も同じ項目で記録して比べ、項目の結果、`/api/health` の中身、`/sitemap.xml` に並ぶ 34 件の URL とヘッダーが前後ですべて同じでした。
> 管理画面（`/admin`・`/admin/users`）は、未ログインではログイン画面に移ります。管理画面の表示と権限の変更はログインが要るので、確認の結果はまだ記録していません。
> どれも本番 Supabase への `supabase db push` は動いていません（マイグレーションを含まないため）。決まりと今の形は [core.md](../03-architecture/core.md) が正です。

業務ロジックを `src/core/` に切り出し、Server Actions（`src/actions/*.ts`、`src/app/**/actions.ts`）を
「ログインユーザーの取得 → core の呼び出し → `revalidatePath` と `ActionResult` への変換」だけの薄い層にします。
core はモノレポ化のときに `packages/core` へ移し、API の Worker からも使います。
**core の設計ルール（`next/*` を import しない、受け取るのは db・認証済みユーザー・入力値だけ、など）は
[03-architecture/core.md](../03-architecture/core.md) が正**です（1-2a で api-plan.md から移しました）。ここには書き写しません。

**D1 との関係**: core は db を引数で受け取るので、「リクエストごとにクライアントを作る」かどうかは呼び出し側だけの問題になります。
呼び出し側は `getPrisma()`（`src/lib/prisma.ts`）で db を取得して core に渡します。この段階の `getPrisma()` は今のシングルトンを返すだけで、
Workers 用の経路は Phase 2-3 で足します。

**PR の分け方**（ドメインごと。どれも動作は変えない）

| PR | 対象 |
| --- | --- |
| 1-2a | 土台: `src/core/` の雛形（ドメインエラーと結果の型、認証済みユーザーの型）、ESLint のルール、`getPrisma()`。小さい猫種（`neko-action.ts`）で形を決める |
| 1-2b | 投稿（`post-action.ts`）。2つの PR に分ける: ① 読み取り（一覧・検索・詳細・サイト全体の集計、共存実績の集計）、② 書き込み（作成・削除・いいね） |
| 1-2c | 植物（`plant-action.ts`、`plant-name-query.ts`）と AI 判定（`plant-identification-action.ts`）。2つの PR に分ける: ① 植物（一覧・検索・詳細と、追加・編集・削除。植物名の正規化も移す）、② AI 判定（回数の上限・判定の記録・既存の植物との突き合わせ） |
| 1-2d | ユーザー・猫（`user-action.ts`、`user-data.ts`）、退会（`settings/account/actions.ts`）。2つの PR に分ける: ① 読み取り（プロフィール・プロフィールの集計・植物コレクション・猫の一覧。`user-data.ts` の `getUserData()` は消し、管理者かどうかは core の `findMe()` で確かめる）、② 書き込み（プロフィールの更新と画像の変更、猫の追加・編集・削除）と退会 |
| 1-2e | 管理（`admin/actions.ts`、`/admin` のページ）、残りの Prisma の直接呼び出し（`sitemap.ts`、`api/health`）。`src/lib/prisma.ts` の default export を削除する |

- 移行中は `src/lib/prisma.ts` の default export（シングルトン）と `getPrisma()` を並べて残し、1-2e で default export を消した。
  `scripts/e2e-seed.ts`・`e2e/plant-page.test.ts` も 1-2e で `getPrisma()` に移した（Node.js の経路を通る）
- 管理者だけの読み取り（1-2e のダッシュボードとユーザー一覧）は、書き込みと同じ `CoreResult` を返し、管理者でなければ `FORBIDDEN` にした。
  ほかの読み取りのように `null` を返すと、API が「権限がない（403）」と「無い（404）」を分けられないため（[core.md](../03-architecture/core.md#戻り値srccoreresultts)）
- 業務ロジックではない `api/health` の `SELECT 1` と、sitemap の一覧取得は web に残してよい（`getPrisma()` を使う）
- 外部サービスを呼ぶ処理（投稿削除と退会での Storage の削除、AI 判定の API 呼び出し、Notion）と `revalidatePath` は web 側に残す。
  core は「消すべき画像のパス」「再検証が必要な植物 ID と `alias_id`」などを戻り値で返す
- ユニットテストは core に移す。core は db を引数で受け取るので、`vi.mock("@/lib/prisma")` ではなくモックの db を直接渡して検証する。
  Server Actions のテストは「ログインの確認と、core の結果の変換」に絞る
- 各 PR の条件は、既存のユニットテストと E2E がすべて通ること
- 1-2a で [overview.md](../03-architecture/overview.md) のディレクトリ構造と [coding-guidelines.md](../02-development/coding-guidelines.md) の
  Server Actions の節を更新し、core の設計ルールを api-plan.md から 03-architecture へ移す

#### 1-3. `reportError` の通知を `after()` に載せる（D5）

> **結果: [#133](https://github.com/yasudaProduct/neko-plant/pull/133) で develop にマージしました（2026-12-12）。** 今の動きは [monitoring.md の「使い方」](../04-operations/monitoring.md#使い方) が正です。

`void notify(...)` を Next.js の `after(() => notify(...))` に置き換えます。`after()` が例外を投げるのは、リクエストの外（Vitest や tsx のスクリプト）と、
実行環境が `waitUntil` を用意していないときです。そのときは `try/catch` で受けて、今と同じ `void notify()` にします。
「例外を投げない」「`await` させない」という今の設計上の制約はそのまま守れます。

- ビルド時の sitemap の事前生成でも `after()` は使え、ページの生成が終わった後に通知が送られます
  （当初この節に「ビルド時は例外を投げる」と書いていたのは誤りでした。Next.js 15.5.28 のコードで確認）
- `next start`・Vercel・OpenNext は、どれも `waitUntil` を Next.js に渡します。OpenNext は Workers の `waitUntil` を渡すので、
  Workers でもこのまま効きます（`@opennextjs/cloudflare` 1.20.20 が使う `@opennextjs/aws` 4.2.2 のコードで確認）

Vercel でも、レスポンスを返した後の処理は保証されていないので、これは今ある潜在的な不具合の修正でもあります。

#### 1-4. Notion クライアントに標準の fetch を渡す（D6）

> **結果: [#134](https://github.com/yasudaProduct/neko-plant/pull/134) で develop にマージしました（2026-12-12）。** `src/lib/notion.ts` の `getNotionClient()` です。

`new Client({ auth, fetch: (url, init) => fetch(url, init) })` にします（2.3.0 は `fetch` オプションに対応済み）。
`node-fetch` は import 時に読み込まれますが、通信には使われなくなります。

- **fetch をそのまま渡さず、関数で包みます。** Notion クライアントは fetch を自分自身を `this` にして呼びます（`fetch.call(client, ...)`）。
  Workers の fetch は `this` が違うと `Illegal invocation` で失敗するため、当初の案（`fetch: globalThis.fetch`）のままだと Workers で
  動きません（ローカルの workerd で、同じ呼び方を再現して確認）
- **Next.js のキャッシュの扱いは変わりません。** Notion への通信はすべて `unstable_cache` の中で行います。Next.js の fetch は、この中では
  個別にキャッシュせず、ページを動的にもしません（Next.js 15.5.28 のコードで確認）。`next build` の出力でも、`/sitemap.xml` は
  今までどおり1時間ごとの再生成で、`/news` の扱いも変わっていません
- `node-fetch` を読み込んでも Workers で問題ないことは、Phase 0 の PoC で確かめました（D6）

#### 1-5. Next.js 16 に上げる（D9）

> **結果: [#140](https://github.com/yasudaProduct/neko-plant/pull/140) で develop にマージし、[#141](https://github.com/yasudaProduct/neko-plant/pull/141) で本番に出しました（2026-12-18）。**
> 本番では、配信している JS が 16.5.2 になったこと、主要ページと `/api/health` が 200 を返すこと、sitemap の件数（34 件）が出す前と同じこと、
> 画像の画質の制限（75 と 90 は表示し、許可していない 80 は 400）が Vercel の画像の最適化でも効くこと、アプリのスクリプトすべてに CSP の nonce が付くことを確かめました。
> 本番 Supabase への `supabase db push` は動いていません（マイグレーションを含まないため）。下は PR の前にまとめた計画と、検証の記録です。

Next.js を 16.5 系の 16.5.2（2026-12-15 のセキュリティリリース）に上げます。16 では Turbopack が既定のビルドになるので、
当初の「ビルドを Turbopack に切り替える」はこの項目に含めます。Vercel 向けのビルドは今の Node.js 用の生成物のままなので、
[P9](#prisma-の生成物について2026-12-11-に確認) の Turbopack の不具合は起きません。単独の PR にし、方針は PR の前にあらためて確認します。

**主な変更**（2026-12-13 に検証用のブランチで確かめた）

| 項目 | 変更 |
| --- | --- |
| パッケージ | `next` と `eslint-config-next` を 16 系に、`eslint` を 8 から 9 に上げる（eslint-config-next 16 は ESLint 9 以上を要求し、同梱のプラグインの eslint-plugin-react・import・jsx-a11y が 10 に未対応。ESLint 9 は 2026-07 にサポートが終わっているが、開発用で本番には入らない）。`npm audit` の moderate 11 件は 0 件になる |
| `overrides` | Next.js 15 のために置いた `sharp` と、`next` 配下の `postcss` を外す。16.5 系（16.5.1・16.5.2）は `sharp` を `^0.35.6`、`postcss` を `8.5.23` で指定していて、どちらも修正版以上になった。残すと `sharp` が、16.5 系の求める 0.35.6 より低い 0.35.5 に抑えられる（PR で追加） |
| lint | `next lint` が廃止されたので、`"lint": "eslint src"` にする（今の `next lint` と、CI の `src/**/*.{ts,tsx}` と同じ範囲）。`.eslintrc.json` は `eslint.config.mjs` に移す |
| 新しい lint ルール | `react-hooks/set-state-in-effect` で3件がエラーになる（`src/app/posts/new/PhotoPlantSection.tsx`・`src/app/posts/new/PostFlow.tsx`・`src/components/ui/carousel.tsx`）。この PR では warn にして動きを変えず、直すのは別の PR にする |
| ビルド | 既定が Turbopack になる。検証用のブランチでは、コンパイルが 31.4 秒から 5.4 秒になった |
| 画像の画質 | 許可される `quality` の既定が 75 だけになり、`src/app/plants/[id]/edit/page.tsx` の `quality={90}` が 400 になる。`images.qualities: [75, 90]` を足す（OpenNext では Next.js 15 でも同じく 400 になるので、どのみち要る） |
| ローカルの画像 | ローカルの IP からの画像の最適化が既定で禁止され、ローカルの Supabase の画像が 400 になる。Supabase の URL がローカルのときだけ `images.dangerouslyAllowLocalIP` を有効にする（本番には効かない） |
| middleware | `middleware.ts` は非推奨になり、後継の `proxy.ts` は Node.js のランタイム専用になった。OpenNext は Node.js の middleware に対応していないので（「今回やらないこと」）、名前は変えずに残す。警告が出るだけで動く |
| Radix の Dialog | Next.js 16.5 が同梱する React 19.3 では、サーバーコンポーネントから Client Component に渡した要素が、サーバーで描画するときに遅延要素（lazy）になる。Radix の Slot は 1.2.4 より前はこれを扱えず、`asChild` の子を描画しない。そのため `/settings/cats` の「編集」と「猫を追加」のボタンがサーバーの HTML から抜け、ハイドレーションエラーになった（Next.js 15 では起きない）。`@radix-ui/react-dialog` を 1.1.6 から 1.3.4（Slot 1.5.3）に上げる（PR で追加） |
| AGENTS.md | `next dev` がリポジトリの直下に `AGENTS.md` を作る。`agentRules: false` と `experimental.agentUpgrade: false` で止める（CLAUDE.md には触らない） |
| tsconfig.json | `next build` が `jsx: react-jsx` と `.next/dev/types/**/*.ts` の追加に書き換えるので、その差分をコミットする |
| 変えないもの | React 18.3.1（16 では非推奨の警告だけで、削除は 17。React 19 は react-day-picker 8 が対応していないので別の作業）。`next/image` の `priority` の非推奨（警告だけ）。画像のキャッシュの既定が 60 秒から 4 時間に延びる件（同じパスに上書きしないので影響しない） |

- 検証用のブランチ（16.5.1、今の Node.js 用の生成物）では、型チェック・ビルド・Vitest（141 件）が通り、DB に繋いだ `next start` で主要ページ・Server Action・CSP の nonce が動いた。
  PR のブランチ（2026-12-15）では、加えて E2E（62 件）が通った。また、Next.js 15 と 16 の `next dev` を並べて、ログインが要るページも含めてブラウザのコンソールのエラーを比べた（上の Radix の Dialog はこれで見つけた）。
  セキュリティリリースの 16.5.2 に上げたあとも、型チェック・lint・Vitest・ビルド・E2E が通り、`next start` で主要ページ・Server Action・CSP の nonce・画像が動いた。
  ログインした状態の8ページ（`/settings/cats` を含む）でも、ブラウザのコンソールのエラーは0件だった。
  ビルドの出力のページごとの扱いは 16.5.1 と同じで、同梱の React（19.3.0-canary-89d7b2b4-20261123）も変わっていない
- **確認**: CI のすべてのジョブ。ビルドの出力で、ページごとの扱い（`○` / `ƒ`、sitemap の再生成の間隔）が今と変わらないこと。
  Vercel のプレビューと本番で、主要ページ・ログイン・投稿・いいね・画像の表示が動くこと
- Next.js 15 と書いているドキュメント（CLAUDE.md・[overview.md](../03-architecture/overview.md) など）と、[commands.md](../02-development/commands.md) の lint の説明を更新する

### Phase 2: Cloudflare 側の環境構築（1〜1.5日）

> **2026-12-28 の時点**: 2-1・2-2・2-4 を済ませ（2026-12-27）、Workers Builds で develop を `cf.neko-and-plant.com`（Access の内側）に出しています。
> 2-3 の3つ目（CI に Workers 用のビルドと Worker の大きさの確認を足す）は、2026-12-28 に PR を出しました。これで Phase 2 の作業は揃い、次は Phase 3 の検証です。

#### 2-1. アカウントと DNS

> **2026-12-26 に書き直しました。** `neko-and-plant.com` のゾーンは既に Cloudflare にあり、Vercel にはプロキシを通して届いています（P4）。
> DNS を移す手順は要らなくなりました。当初は「ゾーンを追加してレコードを取り込み、Vercel 向けは DNS only にして、ネームサーバーを切替の1週間前までに変える」予定でした。

1. Workers Paid を契約する（P1。無料プランでは SSR が CPU 時間の上限に収まらない）。**2026-12-26 に契約した**
2. DNS は今のままにする。Vercel を向いているルートの A レコードは、プロキシを通したまま（2026-12-12 の時点でこの形で動いている）。
   `cf` のレコードは、Worker のカスタムドメイン（`wrangler.jsonc` の `routes`）を初めてデプロイしたときに Cloudflare が作る
3. 検証用のサブドメイン `cf.neko-and-plant.com` を、**Cloudflare Access で自分だけが入れるようにする**。
   検索エンジンへの露出と、本番 DB を使う環境を第三者に触られることを防ぐ
   - Zero Trust（Free）で、`cf.neko-and-plant.com` のホスト名を守る self-hosted のアプリを作り、許可するのは自分のアカウントだけにする。
     **2026-12-27 に、最初のデプロイの前に設定した。** デプロイのあと、新しいプライベートウィンドウで開くと、サイトより先に Access のログイン画面が出ることを確かめた
   - アカウントの Workers をまとめて Access で守る設定は使わない。OpenNext のデプロイがキャッシュの書き込みに使う補助の Worker
     （`open-next-cache-populate`）まで止まるため。補助の Worker はアカウントの workers.dev のサブドメインの上で動くので、
     サブドメインは登録しておく（[deployment.md](../04-operations/deployment.md#公開先)）
   - `workers.dev` のアドレスとプレビュー URL は `wrangler.jsonc` で無効にした（2-3）。Access を通らずに入れる入口を作らないため

#### 2-2. リソースの作成

> **2026-12-26 に、ダッシュボードで3つとも作りました。** ID は `wrangler.jsonc` にあります。
>
> | リソース | 名前 | 設定 |
> | --- | --- | --- |
> | R2 | `neko-plant-opennext-cache` | ストレージクラスは Standard |
> | D1 | `neko-plant-tag-cache` | テーブルは OpenNext のデプロイが作る（`CREATE TABLE IF NOT EXISTS revalidations`。手元の `preview` でも作られることを確かめた） |
> | Hyperdrive | `neko-plant-db` | 接続先は Supabase の直接接続（`db.<プロジェクト>.supabase.co:5432`、ユーザー `postgres`）。クエリのキャッシュは無効。最大接続数は 10 |
>
> DB のパスワードは、Vercel の `DATABASE_URL` と同じもの（リセットしていない）。**DB のパスワードを変えるときは、Hyperdrive の設定も更新する**
> （[database.md](../04-operations/database.md#cloudflare-workers-での接続)）。

```bash
wrangler r2 bucket create neko-plant-opennext-cache
wrangler d1 create neko-plant-tag-cache
wrangler hyperdrive create neko-plant-db --connection-string="<P5 で決めた接続文字列>" --caching-disabled
```

**Hyperdrive のクエリキャッシュは無効にします。** 有効にすると、Hyperdrive が SELECT の結果を数十秒キャッシュするため、
- いいね・投稿の直後に読み直すと古い値が返る
- `/api/health` の `SELECT 1` がキャッシュから返り、DB が落ちていても 200 になる

という不具合が出ます。速度が足りないと分かってから、対象を絞って検討します。

**接続先**: 今の `DATABASE_URL`（Supavisor のトランザクションモード、6543）に Hyperdrive を重ねると、プールが二重になります。
Supabase の**直接接続**か、Supavisor の**セッションモード（5432）**に向けるのが候補です。
Cloudflare の Supabase 向けの手順は**直接接続（Direct connection）**を勧めています（2026-12-12 に確認）。直接接続は IPv6 だけなので、
どちらにするかは P5 の結果（IPv4 アドオンの有無と、Hyperdrive から繋がるか）で決めます。
→ **直接接続に決めました（2026-12-26）。** IPv4 アドオンは無いが、Hyperdrive は IPv6 の直接接続に繋がった（P5）。

#### 2-3. リポジトリへの追加

**3つの PR に分けます（2026-12-22 に決めた）。**

1. Workers 用のビルドで Prisma の生成物を差し替える（下の「Workers 用のビルドで Prisma の生成物を差し替える」）。Cloudflare の準備がなくてもできるので最初に入れる
2. OpenNext と Wrangler を入れ、`getPrisma()` に Workers の経路を足す（残りの項目）。2-2 のリソースの ID が揃ってから
3. CI に Workers 用のビルドと Worker の大きさの確認を足す（Phase 3 の「[CI への追加](#ci-への追加)」の一部を前に出す）。**2026-12-28 に PR を出した**（下の「3つ目の PR」）

> **2つ目の PR（2026-12-26）**: 下の案どおりに入れ、次の点を変えました。手元の確認の結果も下にまとめます。
>
> - `@opennextjs/cloudflare` は **dependencies** に置いた（`wrangler` は devDependencies）。`getPrisma()` が `getCloudflareContext` を読むので実行時に使う。
>   OpenNext のドキュメントも dependencies。OpenNext の CLI が使う `terser` が修正前の版（5.46.0。moderate の GHSA-6jpm-p5cq-9q44）に固定されているので、
>   `overrides` で 5.51.4 に上げた（[deployment.md](../04-operations/deployment.md#security-ジョブが落ちたとき)）。CLI は minify をしないので、terser は実際には動かない
> - `wrangler.jsonc`: 下の案に、公開先（`routes` に `cf.neko-and-plant.com` のカスタムドメイン）、`workers_dev: false`・`preview_urls: false`、
>   `keep_vars: true`（ダッシュボードで登録した変数をデプロイで消さない）を足した。`compatibility_date` は手元の workerd（wrangler 4.177.0）が対応する `2026-12-17`
> - `open-next.config.ts`: `buildCommand` で `NEKO_BUILD_TARGET=workers npm run build` を渡す。`npx opennextjs-cloudflare build` をそのまま実行しても
>   （Workers Builds の既定のビルドコマンドでも）Prisma の生成物が差し替わる
> - スクリプトは `preview` と `cf-typegen` だけ。**`deploy` / `upload` は置かない。** OpenNext は `.env`・`.env.local` などの中身を Worker に埋め込むので、
>   手元からデプロイすると `.env.local` の値が入る。デプロイは Workers Builds だけで行う（[deployment.md](../04-operations/deployment.md#cloudflare-workers移行中)）
> - `cloudflare-env.d.ts` は `--include-runtime=false` で作り、手元の `.env` を読ませない（`CLOUDFLARE_LOAD_DEV_VARS_FROM_DOT_ENV=false`）。
>   既定のままだと、Workers の実行環境の型（680 KB）と、`.env.local` にある変数の名前（E2E 用のものまで）と `process.env` の型の上書きが入るため。
>   バインディングの型は名前だけが効き、中身は `any` になる
> - `getPrisma()`: 下の案の形で入れた。Workers かどうかは `navigator.userAgent`（`Cloudflare-Workers`）で決め、Workers でリクエストの外から呼ばれたら
>   `getCloudflareContext()` のエラーをそのまま投げる。プールは `max: 5`（`maxUses: 1` は使わない。接続はリクエストの中では使い回す）。
>   `initOpenNextCloudflareForDev()` は入れない（`next dev` と E2E は今までどおり Node.js の経路で動く）
> - `.node-version` は 22.23.4（CI と同じ）
>
> **確認（2026-12-26）**:
>
> - Vercel 向けのビルド: ルート表と、33 個の `.nft.json` が追跡するファイル（重複を除いて 1,127 件）が変更前と同じ（違うのはチャンクの名前だけ）。警告も同じ
> - Workers 向けのビルド: Worker は非圧縮 13.5 MiB / gzip 3.2 MiB（`wrangler deploy --dry-run`。PoC は 13.2 MiB）。Prisma のランタイムは `wasm-compiler-edge` だけ
> - 手元の Workers（`npm run preview`。Hyperdrive の `localConnectionString` でローカルの Supabase に繋ぐ）: sitemap の全 URL（植物・投稿・プロフィール）、
>   `/api/health`、`/robots.txt`、404 が正しく返る。ページには `next.config.ts` のヘッダと CSP が、`/_next/static/*` には `_headers` のヘッダと1年のキャッシュが付く。
>   `next/image` は AVIF で返る（ローカルの Storage の画像も）
> - E2E: 手元の Workers に向けて 61 件が通った（ログインの状態は `next dev` で作った。本番のビルドでは開発用のログイン `/signin/dev` が使えないため、
>   それを使う1件は除いた）。投稿・いいね・管理画面を含む。D1 に `revalidatePath` の記録が残った。`next dev` に向けた E2E（64 件）とユニットテスト（624 件）も通った
> - **分かったこと**: `next/image` の最適化の応答には、元の画像の `Cache-Control` に `immutable` があるときしか `Cache-Control` が付かない（OpenNext の作り）。
>   Supabase Storage の画像には付かないので、同じ画像でも毎回変換が走る。Phase 3 で応答時間を測って、キャッシュの要否を決める（V8）

> **3つ目の PR（2026-12-28）**: `pull_request.yml` に `workers-build` ジョブを足しました（[deployment.md](../04-operations/deployment.md#workers-build-ジョブが落ちたとき)）。
> `lint` と `unit-tests` の後に、次の順で動きます。
>
> 1. バインディングの型の確認（`npm run cf-typegen -- --check`）。`wrangler.jsonc` を変えて `cloudflare-env.d.ts` を作り直し忘れたら落ちる。
>    ビルドの出力（`.open-next/`）があると型が変わり必ず落ちるので、ビルドの前に置いた
> 2. Workers 用のビルド（Workers Builds と同じ `npx @opennextjs/cloudflare build`）
> 3. Worker の大きさの確認。`npx wrangler deploy --dry-run` の `Total Upload`（圧縮前）が **20 MiB** を超えたら落とし、値は実行結果のページ（Summary）に出す。
>    Cloudflare の上限は圧縮前の 64 MiB だけ（P1）なので、20 MiB は P9 のような膨らみに上限より前に気づくための目安
>
> - 手元で確かめた結果: dry-run は Cloudflare のアカウントが無くても動き、2 秒で終わる。13,807 KiB（gzip 3,312 KiB）で、Workers Builds のビルドとほぼ同じ。
>   上限を下げると落ちること、wrangler の出力に色が付いていても読めること、大きさの行が無いときと wrangler が失敗したときに落ちることも確かめた
> - 起動時間は Cloudflare に送らないと測れないので入れていない（Workers Builds のデプロイのログに毎回出て、1 秒を超えるとデプロイが失敗する）
> - 「CI への追加」の3つ目（workerd の上での E2E）は、Phase 3 で実行時間を見て決める

- `dependencies` に `@opennextjs/cloudflare`、`devDependencies` に `wrangler` を追加する（当初の案は両方とも devDependencies）
- `wrangler.jsonc`

  ```jsonc
  {
    "name": "neko-plant",
    "main": ".open-next/worker.js",
    "compatibility_date": "<作業日>",
    "compatibility_flags": ["nodejs_compat", "global_fetch_strictly_public"],
    "assets": { "directory": ".open-next/assets", "binding": "ASSETS" },
    "services": [{ "binding": "WORKER_SELF_REFERENCE", "service": "neko-plant" }],
    "r2_buckets": [{ "binding": "NEXT_INC_CACHE_R2_BUCKET", "bucket_name": "neko-plant-opennext-cache" }],
    "d1_databases": [{ "binding": "NEXT_TAG_CACHE_D1", "database_name": "neko-plant-tag-cache", "database_id": "<id>" }],
    "hyperdrive": [{
      "binding": "HYPERDRIVE",
      "id": "<id>",
      // wrangler dev / opennextjs-cloudflare preview ではローカルの Supabase に繋ぐ
      "localConnectionString": "postgresql://postgres:postgres@127.0.0.1:54322/postgres"
    }],
    "images": { "binding": "IMAGES" },
    "observability": { "enabled": true }
  }
  ```

- `open-next.config.ts`

  ```ts
  import { defineCloudflareConfig } from "@opennextjs/cloudflare";
  import r2IncrementalCache from "@opennextjs/cloudflare/overrides/incremental-cache/r2-incremental-cache";
  import d1NextTagCache from "@opennextjs/cloudflare/overrides/tag-cache/d1-next-tag-cache";
  import memoryQueue from "@opennextjs/cloudflare/overrides/queue/memory-queue";

  export default defineCloudflareConfig({
      incrementalCache: r2IncrementalCache,
      tagCache: d1NextTagCache,
      queue: memoryQueue,
  });
  ```

  D1 のテーブルは `opennextjs-cloudflare deploy` が作成するので、手で作る必要はありません

- `public/_headers`: `/_next/static/*` の `Cache-Control: public,max-age=31536000,immutable` に加えて、
  `next.config.ts` の `headers()` と同じセキュリティヘッダ（HSTS、`X-Content-Type-Options` など）を `/*` に付ける（D8）
- **Workers 用のビルドで Prisma の生成物を差し替える**（D2。[P9](#prisma-の生成物について2026-12-11-に確認)。当初の 1-6）。2026-12-22 に PR を出した
  - `schema.prisma` に Workers 用の generator `workers`（`runtime = "cloudflare"`、出力先は `src/generated/prisma-workers`）を足し、`.gitignore` にも加えた。
    今の generator `client`（Node.js 用）はそのまま残す。`prisma generate`（`npm install` の postinstall と `npm run db:pull`）は2つとも作り直す。
    `db pull` は2つの generator をどちらも残す（ローカルの DB で確かめた）
  - **生成物を読む入口を、`package.json` の `imports` の `#prisma/client` と `#prisma/enums` にまとめた。**
    計画では `@/generated/prisma/client` を差し替える予定だったが、1-2 で作った core は生成物を相対パス（`../../generated/prisma/client`）で読んでいて、
    相対パスには別名が効かない（7 ファイルが `Prisma.sql` などの値を読むので、Node.js 用の生成物が Worker に入る）。core では `@/` を使えない
    （モノレポにしたあとに使えない）ので、どこからでも同じ名前で読める `imports` にした。core・`src/lib/prisma.ts`・テストの import をこの2つに変え、
    パスで読む import は ESLint のエラーにした。TypeScript・Vitest・tsx（`scripts/e2e-seed.ts`）・Playwright（`e2e/*.test.ts`）・Next.js は、別名の設定なしで解決できた
  - `next.config.ts` で、`NEKO_BUILD_TARGET=workers` のときだけ、`turbopack.resolveAlias` で2つの入口を Workers 用の生成物に向け、
    `outputFileTracingExcludes` で `node_modules/**/*.wasm` と `node_modules/next/dist/compiled/@vercel/og/**` を追跡から外す。除外の理由と元の不具合はコメントに書いた。
    この環境変数を渡すスクリプト（OpenNext のビルド）は、2つ目の PR で足す
  - **確認（2026-12-22）**:
    - Vercel 向けのビルド: ルート表と、33 個の `.nft.json` が追跡するファイル（計 6,992 件）が develop と同じ。`matches ... files` の警告も出ない
    - Workers 向けのビルド（`NEKO_BUILD_TARGET=workers npx next build`）: サーバーのバンドルが読む Prisma のランタイムは `wasm-compiler-edge` だけで、
      Node.js 用（`runtime/client` と base64 版の Wasm）を読まない。node_modules の Wasm と `@vercel/og` は追跡に入らない。
      `matches 60516 files` の警告は出る（P9 の追跡の不具合で、想定どおり）。Worker の大きさ（PoC の 13.2 MiB 前後になるか）は、2つ目の PR で OpenNext を入れてから測る
  - [database.md の「Prisma の構成」](../04-operations/database.md#prisma-の構成)を更新した
- `src/lib/prisma.ts` の `getPrisma()`（Phase 1-2 で導入）に Workers 用の経路を足す（D1）

  ```ts
  // src/lib/prisma.ts（Phase 2 完了時点の案）
  const omit = { auth_users: { encrypted_password: true, /* ...今と同じ... */ } } as const;

  let nodeClient: PrismaClient | undefined;
  const requestClients = new WeakMap<object, PrismaClient>();

  export function getPrisma(): PrismaClient {
      const cf = getCloudflareContextOrNull();
      if (!cf) {
          // next dev / Vitest / tsx と Playwright / ビルド時の sitemap 事前生成 / 移行期間中の Vercel
          return (nodeClient ??= new PrismaClient({
              adapter: new PrismaPg(pgPoolOptions(process.env.DATABASE_URL)), // 1-1 と同じ
              omit,
          }));
      }
      // Workers ではソケットをリクエスト間で共有できないため、リクエスト(ctx)ごとに作る。
      // Workers 用のビルドでは、PrismaClient は next.config.ts の別名で Workers 用の生成物になっている（P9）
      let client = requestClients.get(cf.ctx);
      if (!client) {
          client = new PrismaClient({
              adapter: new PrismaPg({
                  connectionString: cf.env.HYPERDRIVE.connectionString, // pgPoolOptions は通さない
                  max: 5, // 仮の値。接続を確立している間のソケットは同時に 6 本まで（P1）なので、それより小さくする
                  connectionTimeoutMillis: 5_000,
              }),
              omit,
          });
          requestClients.set(cf.ctx, client);
      }
      return client;
  }
  ```

  - `getCloudflareContextOrNull()` は **Workers 上で context が取れないときはエラーにする**（フォールバックで Node 用のシングルトンを作ると、本番でリクエスト間の共有が起きて壊れるため）
  - `ctx` が1リクエストの中で同じオブジェクトであること（middleware・RSC・Server Action をまたいで）は、PoC で確かめた（Phase 0 の手順5）
  - `omit` の多層防御（`auth.users` の秘匿列）は両方の経路で同じ設定を使う
  - Node.js の経路は、1-1 と同じく `pgPoolOptions()` を通す。node-postgres の TLS とタイムアウトを Prisma 6 と同じ動きにするため
    （[database.md](../04-operations/database.md#アプリから-db-への接続)）
  - **Hyperdrive の接続文字列には `pgPoolOptions()` を通さない**。`pgPoolOptions()` は Supavisor に直接つなぐときの TLS を Prisma 6 に揃えるためのもので、
    Hyperdrive には当てはまらない。`@cloudflare/workers-types` の型の説明でも、`connectionString` は「ドライバや ORM にそのまま渡せる接続文字列」とされている。
    DB との間の TLS は Hyperdrive の設定（`wrangler hyperdrive create` の `--sslmode`。PostgreSQL では `require` / `verify-ca` / `verify-full`）で決まる。繋がることは V11 で確かめる
  - リクエストごとに node-postgres のプールができるので、`max` を明示する。既定は 10 で、1つのリクエストで並行して投げたクエリの数だけ接続を開きうるため、
    Workers の同時接続数の上限（P1）を超えないようにする。`connectionTimeoutMillis` も既定は無制限なので、Node.js の経路と同じ 5 秒にする。
    OpenNext のドキュメントの Prisma の例は `maxUses: 1`（接続を使い回さない）を渡していて、PoC もその形で動いた。どちらの設定にするかはここで決める
- `.gitignore` に `.open-next`、`.wrangler`、`.dev.vars*` を追加する
- `.node-version`（22）を置き、Cloudflare のビルド環境の Node.js を CI と揃える
- `npm run cf-typegen` で `cloudflare-env.d.ts`（バインディングの型）を生成する

#### 2-4. デプロイ経路

> **2026-12-27 に Workers Builds を繋ぎ、develop を `cf.neko-and-plant.com` に出しました。** 入れた値は下の表のとおりです。
> ダッシュボードにしか無い設定は [deployment.md](../04-operations/deployment.md#デプロイworkers-builds) にまとめました。

**Workers Builds（Cloudflare の Git 連携）を使います。** GitHub に Cloudflare の API トークンを置かずに済みます。

| 設定 | 値 |
| --- | --- |
| 本番ブランチ | **`develop`**（2026-12-27 に決めた。検証のあいだだけ）。develop へのマージで `cf.neko-and-plant.com` にデプロイされる。Phase 4 で `main` に戻す |
| ビルドコマンド | `npx @opennextjs/cloudflare build` |
| デプロイコマンド | `npx @opennextjs/cloudflare deploy` |
| プレビューコマンド | `npx wrangler preview`（既定の値。作る画面で必須の欄なので入れたが、プレビューのビルドは無効なので動かない） |
| 本番以外のブランチ | ビルドしない（2026-12-22 に決めた。ダッシュボードでプレビューのビルドを無効にし、`wrangler.jsonc` の `preview_urls: false` でプレビュー URL も無効にしてある） |
| Worker 単位の Access（作る画面の「Cloudflare Access で保護」） | 無効（下の「Access」） |

**本番ブランチを develop にした理由**: `main` にはまだ `wrangler.jsonc` と `open-next.config.ts` が無く、Workers 用のビルドができません。
また、develop にマージしたものを本番（Vercel）に出す前に、`cf.neko-and-plant.com` で確かめられます。

**コマンドは scope 付きの名前で書きます。** scope の無い `opennextjs-cloudflare` は、npm では `@opennextjs/cloudflare` の管理者とは別の人が名前を押さえているパッケージです
（2026-12-27 に確認。中身は2ファイルだけで、コマンドを持たない）。リポジトリの依存が入っていれば手元の `@opennextjs/cloudflare` が使われますが、
入っていないときに `npx` がそちらを取ってきて動かさないよう、OpenNext の手順どおり `npx @opennextjs/cloudflare` にしました。
`package.json` のスクリプト（`npm run preview`）は依存のコマンドを直接使うので、`opennextjs-cloudflare` のままで問題ありません。
なお、Cloudflare が設定ファイルを足す PR を自動で作るのは、デプロイコマンドが `npx wrangler deploy` のときだけで、今の設定では作られません。

アプリのデプロイと DB の反映（`supabase-deploy.yml`）の順序を制御したくなったら、GitHub Actions で
`supabase db push` → `opennextjs-cloudflare deploy` を `needs:` で繋ぐ方式に移します。今の「どちらが先でも壊れないように作る」
という方針のままなら、Workers Builds で十分です。

**プレビューを使わない理由**: プレビュー URL のバージョンは本番と**同じバインディング**（R2・D1・Hyperdrive の先の本番 DB）を使い、
Access を通らずに入れる入口にもなるためです。PR ごとの確認は、CI（Phase 3 の「[CI への追加](#ci-への追加)」）と手元の `npm run preview` で行います。

**Access**: 作る画面の「Cloudflare Access で保護」は、Worker 単位の Access です。Worker のルート・カスタムドメイン・`workers.dev`・プレビューのすべてにかかります。
`cf.neko-and-plant.com` は 2-1 のホスト名の Access で守っているので、無効にしました。有効にすると二重になるうえ、Phase 4 で外し忘れると、
本番（`neko-and-plant.com`）にもログインが要るようになります。

**変数の置き場**: `NEXT_PUBLIC_*` と、sitemap の事前生成に使う `DATABASE_URL`・`NOTION_*` は、Workers Builds のビルドの変数に置きます
（`DATABASE_URL` と `NOTION_*` はシークレットにする）。実行時の変数とシークレットは Worker の設定に置きます（[5. 環境変数の置き場](#5-環境変数の置き場)）。

**API トークン**: Workers Builds が作ったトークン（`neko-plant build token`）には、D1 と Hyperdrive の編集の権限が最初から入っていました
（2026-12-27 に確認。デプロイで D1 のテーブルを作るのに要る）。Cloudflare のドキュメントにある一覧より広く、R2・KV・Queues・Workers AI・
メールのルーティングなどの権限も入っています。このまま使い、絞るかどうかは Phase 5 までに決めます（[6. リスクと対策](#6-リスクと対策)）。

**繋いだときの手順と結果（2026-12-27）**

1. ダッシュボードで GitHub のリポジトリを選び、上の表の値で Worker `neko-plant` の Workers Builds を作った。**作る画面にはブランチの欄が無く**、
   本番ブランチはリポジトリの既定のブランチ（`main`）になる。保存すると最初のビルドが `main` で始まるが、`main` には `open-next.config.ts` が無いので、
   OpenNext は（CI の中では設定ファイルを作るかを聞かずに）エラーで止まり、何もデプロイされない（OpenNext 1.21.2 のコードで確認）
2. Settings → Build → Branch control で、本番ブランチを `develop` に変えた
3. develop の最初のビルドは、develop 向けの Deploy Hook を作って呼び、始めた。
   ダッシュボードや Deploy Hook から始めたビルドは、GitHub のコミットにチェックを付けない（Actions と Vercel の結果だけが載る）
4. develop（`32b49ab`）のビルドとデプロイは、約2分で成功した
   - Node.js 22.23.4（`.node-version`）と npm 10.9.2。`npm clean-install` の `postinstall` で、2つの Prisma の生成物ができた
   - Next.js のビルドで `/sitemap.xml` の事前生成も通った（ビルドの変数の `DATABASE_URL` で本番の DB を読んだ）
   - OpenNext のデプロイが R2 にキャッシュを8件書き、D1 にテーブルを作った（補助の Worker が workers.dev のサブドメインで動いた）
   - Worker は **13,806 KiB（gzip 3,312 KiB）**、起動時間は **166 ms**。バインディングは6つとも付き、公開先は `cf.neko-and-plant.com`（カスタムドメイン）だけだった
   - 警告は既知のものだけだった（`middleware` の名前、React 18、Prisma の Wasm の追跡（P9）、ライブラリの中のコードへの esbuild の警告）。
     `npm audit` の moderate 1件は、Tailwind がビルドのときだけ使う `postcss-selector-parser` で、本番の依存には無い
5. デプロイの直後は `cf.neko-and-plant.com` を名前解決できず（デプロイの4分後に確認）、しばらくして繋がった。`cf` のレコードは最初のデプロイで作られるので、
   初めてのときだけ反映を待つ。そのあと、Access のログイン画面が先に出ること、ログインのあとで `/api/health` が `{"status":"ok","database":"ok"}` を返すこと
   （Hyperdrive から本番の DB に繋がる）を確かめた

push で始まるビルドは、2026-12-28 にこの記録（[#167](https://github.com/yasudaProduct/neko-plant/pull/167)）を develop にマージしたときに確かめました。
マージから十数秒でビルドが始まり、約2分で成功して、マージコミットに `Workers Builds: neko-plant` のチェックが付きました
（Deploy Hook で始めたビルドと違い、結果を GitHub でも見られる）。

### Phase 3: 検証（1〜2日）

> **2027-01-01 の時点**: 機能の確認（V1〜V13）と速度・制限の確認を、AI 判定を除いて終えました（[機能の確認の結果](#機能の確認の結果)・[速度と制限の確認](#速度と制限の確認)）。
> AI 判定は Gemini の残高切れで確かめられなかったので、残高を足してから確かめます（[Phase 4](#phase-4-本番の切替05日--監視) の手順 7）。次は Phase 4 です。

`cf.neko-and-plant.com`（Cloudflare Access の内側）に、`NEXT_PUBLIC_APP_BASE_URL=https://cf.neko-and-plant.com` でビルドしたものを出して確認します。
2-4 のとおり、develop にマージしたものが Workers Builds でここに出ます。

> **本番の Supabase への変更**: Google ログインを検証するには、Supabase Auth の Redirect URLs に
> `https://cf.neko-and-plant.com/auth/callback` を追加する必要があります。**本番の Supabase の設定変更なので、実施前に確認を取ります**。
> 検証が終わったら削除します。**2026-12-29 にブラウザでの確認を終えたので削除する**
> （Gemini の残高を足したあとに cf. で AI 判定を確かめるときは、そのあいだだけ足し直す。下の「[機能の確認の結果](#機能の確認の結果)」）。

検証環境は**本番の DB に繋がる**ため、操作は検証用のアカウントだけで行い、作った投稿は最後に削除します。

#### 機能の確認

| # | 確認 | 主に見るもの |
| --- | --- | --- |
| V1 | Google ログイン / メール・パスワードログイン / ログアウト | Supabase のクッキーが middleware で更新されるか |
| V2 | 未ログインで `/posts/new` などを開くと `/signin` へ、一般ユーザーで `/admin` を開くと `/` へ | middleware のリダイレクト |
| V3 | 画像3枚の投稿（直接アップロード → AI 判定 → 植物タグ → 投稿） | `Buffer` / base64、Server Action、Gemini への fetch |
| V4 | 投稿の直後にトップ・植物詳細・プロフィールへ反映される | `revalidatePath` とタグキャッシュ |
| V5 | いいね、投稿削除（service role での Storage 削除）、プロフィール画像の変更、猫の登録 | `$transaction`、service role |
| V6 | `/news` と `/news/[id]` が表示され、1時間後に更新が反映される | `unstable_cache` と R2 |
| V7 | `/sitemap.xml` に植物・投稿・プロフィール・お知らせが入り、1時間後に再生成される | ISR とメモリキュー |
| V8 | `next/image` が AVIF / WebP で返る（レスポンスの `Content-Type`）。同じ画像を2回開いたときの応答時間 | `IMAGES` バインディング。応答に `Cache-Control` が付かず毎回変換が走っていた（2-3 の確認）ので、Phase 3 で Worker の入口にキャッシュを足した（下の「[写真の表示](#写真の表示v8)」） |
| V9 | ブラウザのコンソールに CSP 違反が出ず、GA4 が計測される | nonce の受け渡し（D7） |
| V10 | HTML と `/_next/static/*` の両方にセキュリティヘッダが付いている | `public/_headers`（D8） |
| V11 | `/api/health` が 200。Hyperdrive の接続先を誤らせると 503 になる | ヘルスチェックが本当に DB を見ているか |
| V12 | わざとエラーを起こして `ERROR_WEBHOOK_URL` に届く | `after()`（D5） |
| V13 | 404 / エラーページ、`/robots.txt`、`/manifest.webmanifest` | |

#### 機能の確認の結果

2026-12-28〜2027-01-01 に確かめ、**AI 判定（下）を除いて、すべて満たしました**。
スクリプト（curl で cf. と本番を見比べる）は `check` を3回（12-28 の 22 時台、12-29 の 11 時台、2027-01-01 の 3 時台）流し、
3回とも NG は 0 件でした。ブラウザでの確認は 12-29 に検証用の Google アカウントで行い、最後に退会しました。

| # | 結果 | 確かめ方 |
| --- | --- | --- |
| V1 | OK（Google でログイン → ログアウト → もう一度ログイン） | ブラウザ。メール・パスワードのログインは開発用の画面（`/signin/dev`）にしかなく、本番と同じビルドでは使えないので見ていない |
| V2 | OK | 未ログインで6ページ（`/posts/new`・`/plants/new`・`/settings/*` の3つ・`/admin`）が `/signin` への 307 になるのはスクリプト。一般ユーザーの `/admin` が `/` に戻るのはブラウザ |
| V3 | **投稿は OK。AI 判定は失敗**（Gemini の残高切れ。下） | ブラウザ。写真3枚。植物は検索で既存のものを選んだ |
| V4 | OK | ブラウザ（トップ・植物詳細・プロフィール） |
| V5 | OK（猫の登録、プロフィール画像の変更、いいねと取り消し、投稿の削除） | ブラウザ |
| V6 | OK（一覧と詳細が 200。件数は本番と同じ） | スクリプト。1時間ごとの更新は、本番のお知らせを変えずに済むよう、手元の workerd で間隔を縮めて確かめた |
| V7 | OK（1時間以上たってから流すと作り直されていた。34 件） | スクリプト（`later`） |
| V8 | OK（2回目からキャッシュから返る） | スクリプト（下の「[写真の表示](#写真の表示v8)」） |
| V9 | OK（アプリが原因の CSP 違反は出ない。GA4 のリアルタイムにも数えられた） | スクリプト（script タグ 20 個のすべてに CSP と同じ nonce が付き、nonce はリクエストごとに変わる）とブラウザ。GA4 は 12-30 に、広告ブロッカーの無いブラウザで見た（下） |
| V10 | OK（HTML と `/_next/static` の両方に、本番と同じ値） | スクリプト |
| V11 | OK（200） | スクリプト。DB に繋がらないときの 503 は、手元の workerd で確かめた |
| V12 | OK（2027-01-01。scope `getNewsItem` の通知が Slack に届いた） | Worker に `ERROR_WEBHOOK_URL`（Slack の Incoming Webhook）をシークレットで入れ、スクリプトで存在しないお知らせを開いて 500 を1回起こした。レスポンスの後に送る仕組みは、先に手元の workerd でも確かめた。この起こし方は、存在しないお知らせを 404 にしてからは使えない（[外から起こせる失敗は通知しない](../04-operations/monitoring.md#外から起こせる失敗は通知しない)） |
| V13 | OK（404 の画面、`/robots.txt`、`/manifest.webmanifest`） | スクリプト |
| 退会 | OK（Storage の `posts`・`user_profiles`・`user_pets` に、そのユーザーのフォルダが残らない） | ブラウザ |

ブラウザのコンソールには次の3つが出ました。どれもアプリの不具合ではありません。

- `www.googletagmanager.com`（GA4）と `static.cloudflareinsights.com`（Web Analytics）のスクリプトが `net::ERR_BLOCKED_BY_CLIENT`。
  ブラウザの広告ブロッカーが止めたもので、リクエストは出ているので CSP は通っている（CSP が止めるときは、リクエストを出す前に CSP 違反と出る）。
  GA4 のリアルタイムに出なかったのもこのため。ブロッカーの無いブラウザで開き直すと、GA4 のリアルタイムに数えられた（12-30）
- `static.cloudflareinsights.com` は、ゾーンの Web Analytics の自動挿入（[Phase 4](#phase-4-本番の切替05日--監視) の事前）。
  本番のページにも入っていて、CSP と同じ nonce が付いていることを 2026-12-29 にもう一度確かめた
- `/manifest.webmanifest` の読み込みが CSP（`default-src 'self'`）に止められた。cf. だけで起きる。ブラウザは manifest を Cookie なしで読みに行くので、
  Access がログイン画面（別のドメイン）へ転送し、その転送先を CSP が止める。Access の無い本番では起きない

AI 判定（V3）では、Gemini が HTTP 402（`Your prepayment credits are depleted`。前払いの残高切れ）を返していました
（Workers Logs に残った、scope `identifyPlantFromImage.ai` のエラー）。

- Worker から Gemini まで届き、API キーも有効だった（Workers の問題ではない）。Worker には本番（Vercel）と同じキーを入れたので、本番の AI 判定も同じく失敗する
- 画面では、写真ごとに「AI判定に失敗しました」と出て、検索で植物を選ぶよう案内される。投稿はできる
- 残高はすぐには足さないことにした。足したら、Workers で AI 判定を確かめる（[Phase 4](#phase-4-本番の切替05日--監視) の手順 7）。
  運用の手順は [ai-plant-identification.md](../03-architecture/ai-plant-identification.md#api-が失敗したとき) に書いた

#### 速度と制限の確認

- P6 と同じページの TTFB を Vercel と比べる。目安は **Vercel より遅くならないこと**。
  P6 は米国から測った値なので、両方とも日本から測り直して比べる（Vercel の Function は既に東京にあるので、速くなることは期待しない）。
  **2026-12-29 に、実用上は満たしたと判断した**（下の「測り直した結果」）
- Workers のメトリクスで、リクエストあたりの CPU 時間が上限に対して十分に小さいか。
  **P99 で 1.1 秒（上限は 30 秒）で、満たした**（下の「Workers のメトリクス」）
- Supabase 側の接続数（Hyperdrive のプールの上限が、Supabase のプランの最大接続数に収まっているか）。
  **ブラウザでの確認のあと（2026-12-29）に見て、最大 19（上限は 60）で、満たした**（Supabase のダッシュボードの Reports → Database の「Peak connections」。
  Vercel・Hyperdrive（プールの上限は 10）・Supabase 自身のサービスの接続を合わせた数）

2026-12-28 の 22 時台に日本から、P6 と同じ4ページを本番と cf. で交互に7回ずつ測りました（curl。中央値、単位は ms）。
待ち時間は、TTFB から TLS が終わるまでの時間を引いたもの（サーバーの処理と、その先の往復）です。

| ページ | 本番の TTFB | cf. の TTFB | 本番の待ち時間 | cf. の待ち時間 |
| --- | --- | --- | --- | --- |
| `/` | 992 | 1570 | 635 | 1234 |
| `/plants` | 912 | 1360 | 656 | 1088 |
| `/plants/27` | 842 | 1443 | 560 | 1130 |
| `/posts/15` | 818 | 1942 | 546 | 1556 |

- cf. が 0.4〜1.1 秒遅く、目安（Vercel より遅くならないこと）を満たさなかった
- 日本から測ったが、本番と cf. の両方が Cloudflare の SJC（サンノゼ）に着いた（回線と Cloudflare の経路で決まる。本番も Cloudflare を通っている）。
  本番は、その先の Vercel の Function が東京で動き、同じ東京の DB に問い合わせる。cf. の Worker は SJC でそのまま動くので、
  DB に問い合わせるたびに東京と往復していた（Hyperdrive は接続を DB の近くで保つが、問い合わせの往復は Worker と DB の距離で決まる）
- **Worker を DB の近くで動かす `placement`（`aws:ap-northeast-1`）を入れた**（[deployment.md](../04-operations/deployment.md#worker-を動かす場所)）。
  入れたあとに同じ方法で測り直した（下の「測り直した結果」）
- `/posts/[id]`・`/plants/[id]`・`/[aliasId]`・`/news/[id]` では、`generateMetadata`（タイトルや OGP）とページ本体が同じデータを別々に読んでいた。
  **React の `cache` で、1回の表示の中では1回だけ読むようにした**（[coding-guidelines.md](../02-development/coding-guidelines.md#ページでのデータの読み取り)）。
  手元で、返事をしない偽の DB に繋ぎに来る数を数えると、最初の表示でプロフィールが 2 → 1、植物が 8 → 6 になった。placement・写真のキャッシュとあわせて、マージ後に測り直した（下の「測り直した結果」）。
  `/posts/[id]` と `/[aliasId]` では、`getPost`・`getUserProfile` の中のログインの確認（`getActor()`。ログイン中は Supabase Auth に問い合わせる）も2回から1回になった。
  投稿する画面（`/posts/new`）・猫の設定（`/settings/cats`）・管理画面（`/admin`）は、1回の表示の中で別々の所から `getActor()` を2回呼ぶ。`getActor()` 自体を `cache` で包めばまとめられるが、テスト（Vitest）の React 18 に `cache` が無いので、React 19 に上げるときに回す

**Workers のメトリクス（2026-12-28 の分）**

placement を入れた直後（12-28 から 12-29 に変わるころ）に、Worker の Metrics と Observability を見ました（写真のキャッシュと2回読みの修正を入れる前）。

- CPU 時間は P99 で 1.1 秒。上限（Workers Paid の既定は 30 秒）よりずっと小さい
- 起動時間（Worker を読み込み、グローバルスコープを実行する時間）は P99 で 465 ms。上限は 1 秒で、超えるとデプロイが失敗する（エラー 10021）。
  2026-12-27 のデプロイのログでは 166 ms だった。Worker が大きくなると上限に近づくので、見張る値にする
- リクエスト時間と Wall time は P99 で 1.85 秒。写真の変換（V8 で 1 枚 1.0〜1.9 秒）で決まっていたと考えている
- 上の3つは、見たときまでの 24 時間分の値で、placement を入れる前の版も混ざっている

ページごとの値は、Observability の Invocations の一覧から読みました（placement の後に TTFB を測った 23:51〜23:55 の分。単位は ms）。

| ページ | 回数 | CPU 時間 | Wall time | 待ち（Wall − CPU） |
| --- | --- | --- | --- | --- |
| `/posts/15` | 7 | 200（99〜481） | 453（144〜889） | 138 |
| `/plants/27` | 7 | 167（79〜545） | 210（128〜824） | 73 |
| `/plants` | 3（一覧に見えた分） | 126・151・265 | 207・299・580 | 81・148・315 |

- `/posts/15` と `/plants/27` は中央値（最小〜最大）。待ちは、回ごとの Wall − CPU の中央値
- 時間の大半は CPU だった。DB などの待ちは、中央値で 73〜138 ms
- 7回のうち 2〜3 回は CPU が 330〜550 ms で、残りは 80〜240 ms だった。重い回は、そのページを初めて処理する Worker に当たった回と考えている。
  アクセスが少ないうちは、利用者も同じ遅さに当たる
- `/posts/15` の待ちが `/plants/27` の約 2 倍だった。投稿をタイトル用とページ用に2回読んでいたためと考え、2回読みを直した（上）
- 軽い回でも CPU が 80〜240 ms かかる。どこで CPU を使っているか（CPU のプロファイル）は、まだ調べていない。Phase 4 で切り替えたあとも遅ければ調べる

**測り直した結果（2026-12-29）**

placement・写真のキャッシュ・2回読みの修正を cf. に出したあとで、同じ4ページを本番と cf. で交互に15回ずつ測りました
（2026-12-29 の 18 時台。単位は ms。TTFB は中央値（最小〜最大）、待ち時間は中央値）。cf. の 60 回は、すべて東京の近く（`cf-placement: remote-NRT`）で動きました。

| ページ | 本番の TTFB | cf. の TTFB | 本番の待ち時間 | cf. の待ち時間 |
| --- | --- | --- | --- | --- |
| `/` | 895（689〜1173） | 985（810〜1336） | 623 | 686 |
| `/plants` | 787（643〜1591） | 861（744〜1388） | 515 | 568 |
| `/plants/27` | 783（645〜904） | 922（732〜1119） | 518 | 594 |
| `/posts/15` | 812（641〜1084） | 791（716〜989） | 550 | 518 |

3回の測定で、cf. と本番の差は次のように縮みました（cf. − 本番。「TTFB の差 / 待ち時間の差」、単位は ms）。

| ページ | 12-28 22:56（placement の前。7回） | 12-28 23:51（placement の後。7回） | 12-29 18:23（3つとも入れた後。15回） |
| --- | --- | --- | --- |
| `/` | +578 / +599 | −49 / −119 | +90 / +63 |
| `/plants` | +448 / +432 | +341 / +257 | +74 / +53 |
| `/plants/27` | +601 / +570 | +10 / −19 | +139 / +76 |
| `/posts/15` | +1124 / +1010 | +215 / +216 | −21 / −32 |

- cf. の待ち時間は、1,088〜1,556 ms から 518〜686 ms になった（0.5〜1.0 秒の短縮）
- **目安（Vercel より遅くならないこと）は、実用上は満たしたと判断した**。厳密には、3ページで待ち時間が 0.05〜0.08 秒遅い。
  ただ、ページの処理を変えていない `/` と `/plants` でも、差は 23:51 と 12-29 の間で 0.14〜0.27 秒動いた。0.1 秒より小さい差は、測るたびの揺れに埋もれる
- 手元から着いた Cloudflare の拠点は、測るたびに変わった（22:56 は両方 SJC、23:51 は本番 LAX・cf. SJC、12-29 は本番 SJC・cf. LAX）。
  TTFB の差には拠点までの接続の違い（12-29 は 0.01〜0.06 秒）が入るので、Workers と Vercel を比べるときは待ち時間の差を見る
- 2回読みの修正のあとで `/posts/15` の差が +215 から −21 になったが、揺れと区別できるほどではない
- この4ページは R2・D1 のキャッシュを使わない（使うのはお知らせと sitemap だけ）。残りの差は、Worker の中の処理（ページを組み立てる CPU の時間など）と考えている（上のメトリクス）
- cf. は Cloudflare Access の内側にあり、アクセスも検証の分しかない。**Phase 4 で切り替えたあと、実際のアクセスがある状態で測り直す**（[Phase 4](#phase-4-本番の切替05日--監視) の手順 6）。
  2027-01-03 に測り直し、目安を満たした（[切替の結果](#切替の結果2027-01-01)）

#### 写真の表示（V8）

2026-12-28 に日本から、同じ写真（AVIF）を本番と cf. で3回ずつ取りました（curl）。

| | 本番（Vercel） | cf. |
| --- | --- | --- |
| TTFB（ms） | 495 / 446 / 390 | 1,868 / 1,017 / 1,756 |
| `Cache-Control` | `public, max-age=14400, must-revalidate` | 無し |
| 大きさ | 29,343 B | 45,718 B |

- cf. は毎回 1〜2 秒かかり、2回目からも速くならなかった。2-3 で分かっていたとおり、OpenNext は元の画像の `Cache-Control` に `immutable` が無いと
  応答に `Cache-Control` を付けないので、表示のたびに Supabase から元の画像を取り直して変換していた。ブラウザにも残らない。OpenNext に変える設定は無い
- **Worker の入口で、変換した写真を Cache API に 4 時間置くようにした**（[deployment.md](../04-operations/deployment.md#写真のキャッシュ)）。
  OpenNext の説明にある Custom Worker のやり方で `.open-next/worker.js` を包み、`/_next/image` だけを扱う。応答には本番と同じ `Cache-Control` を付ける。
  手元の workerd では、同じ写真の 1 回目が 1.1 秒、2 回目からが 0.01 秒になった。マージ後に cf. で測り直した（下）
- 選ばなかった案
  - Workers Cache（`wrangler.jsonc` の `cache`）: Worker のすべての応答にかかるので、ページや ISR の応答まで見直す必要がある。
    有効にすると、静的ファイルへのアクセスも Workers のリクエストとして課金される
  - `/cdn-cgi/image` の URL で変換する loader: アプリが写真の URL を作る方法が変わり、Vercel と Workers の両方で動かすあいだは分岐が要る。ゾーンの設定も要る
- 入口を変えたので、`cloudflare-env.d.ts` の型は入口（`cloudflare-worker.mjs`）を読む形になり、ビルドの出力（`.open-next/`）の有無で変わらなくなった。
  `npm run cf-typegen` で `.open-next/` を消すのをやめた（2-3 の3つ目の PR で、消してから作るようにしていた）
- 残したこと
  - AVIF が本番の約 1.5 倍の大きさ。Next.js 自身は AVIF に変換するときに画質の値を下げる（75 なら 47 相当）が、OpenNext は 75 のまま Cloudflare Images に渡すため。
    直すなら `next.config.ts` の `images.qualities` にも関わるので、別に扱う
  - Cloudflare Images の無料枠（変換の組み合わせが月 5,000）。キャッシュしても数は減らない。Phase 4 の前に見積もる（[Phase 4](#phase-4-本番の切替05日--監視) の事前）
  - 削除した投稿の写真が、キャッシュに最長 4 時間残る（今の本番の Vercel も同じ）。急ぐときはタグで消す（deployment.md）

キャッシュを cf. に出したあとの 2026-12-29 の 11 時台に、同じ方法で測り直しました。

| | 本番（Vercel） | cf. |
| --- | --- | --- |
| TTFB（ms） | 496 / 479 / 559 | 1,201 / 629 / 665 |
| `Cache-Control` | `public, max-age=14400, must-revalidate` | 本番と同じ |
| `Cache-Status` | （見ていない） | 1回目は `next-image; fwd=uri-miss; stored`、2・3回目は `next-image; hit` |
| 大きさ | 29,343 B | 45,718 B（AVIF） |

- 1回目で変換してキャッシュに置き、2回目からはキャッシュから返った。応答に `Cache-Control` が付いたので、ブラウザにも残る
- 2・3回目どうしで比べると、cf. は本番より 0.11〜0.15 秒遅い（前は 0.6〜1.4 秒遅かった）。
  キャッシュは Worker が動く東京の近くにある。手元からのアクセスは米国の拠点に着くことが多く（TTFB の3回の測定では毎回 SJC か LAX）、
  キャッシュから返すときも東京まで往復するので、その分が残っていると考えている
- 大きさは前と同じ（上の「残したこと」）

#### CI への追加

CI に次の確認を足します。1つ目と2つ目は、2-3 の3つ目の PR で前に出しました（2026-12-28。`pull_request.yml` の `workers-build` ジョブ）。
3つ目は Phase 3 で `playwright.yml` に足しました（2026-12-28。`e2e (workers)`）。

- `opennextjs-cloudflare build` で、Worker のバンドルが作れなくなる変更を PR の段階で止める（**2-3 で入れた**）
- **Worker の大きさを確かめる**。`wrangler deploy --dry-run` の大きさが決めた値（例: 非圧縮 20 MiB。PoC では 13.2 MiB）を超えたら失敗させる。
  P9 の Turbopack の不具合のように、ビルドは通るのに Worker だけが膨らむ変化を自動で止めるため（**2-3 で入れた**。上限の目安は 20 MiB にした）
- **`opennextjs-cloudflare preview`（workerd）に対して、主要ページと Server Action を確かめる**（**Phase 3 で入れた**）。今の E2E は `next dev`（Node.js と Node.js 用の生成物）に対して流しているので、
  本番と同じ Workers 用の生成物と workerd の組み合わせは、このジョブでしか毎回は確かめられない（P9）。
  実行時間が短かったので、Playwright の `@public` をそのまま流すことにした。`playwright.yml` を2つの組（`e2e (dev)` / `e2e (workers)`）にして並べて流すので、
  PR の待ち時間はほとんど延びない。手元では 32 件が 57 秒で通った（`/plants` の「もっと見る」で、未認証で呼べる Server Action の検索も通る）。
  開発用のログイン画面（`/signin/dev`）を使う1件は、本番と同じビルドではログインできない画面なので、`@dev-login` を付けて外した。
  ログインが要る Server Action（投稿・いいね・削除など）は、続く PR で足した（2026-12-28）。本番と同じビルドでは `/signin/dev` でログインできないので、
  テストの準備で Supabase の API にログインし、アプリと同じ `@supabase/ssr` に作らせた Cookie をブラウザに入れる（`e2e/auth-api.setup.ts`）。
  `@user` の 24 件と `@admin` の 5 件が加わり、手元では準備の 2 件を含めて 63 件が 2.1 分で通った。
  AI 判定の設定（mock と上限）は、dev の組では Playwright が `next dev` に渡しているが Worker には届かないので、プレビューの `--var` で渡す
  （渡さずに流すと、投稿フローの 3 件が本番向けの上限（1分に10回）に掛かって落ちた）。
  手元の workerd では、AI は mock、DB と Storage は手元の Supabase なので、本物の AI（Gemini）・Hyperdrive・本番の Supabase との組み合わせは、
  これまでどおり Phase 3 のブラウザでの確認（V3〜V5）で見る

### Phase 4: 本番の切替（0.5日 + 監視）

**事前**

- DNS の移管は要らない（ゾーンは既に Cloudflare にある。P4）
- Cloudflare のゾーン設定（2026-12-26 の P4 の確認をもとに書き直した）
  - SSL/TLS は **Full (strict)**（設定済み）
  - **Always Use HTTPS を有効にする**（P4 の 2026-12-26 には無効で、Vercel が http を https に転送していた。切替後は Worker が転送しないため）。
    **済み**（2027-01-01 にダッシュボードで有効にした）。同じ日に `http://neko-and-plant.com/` を GET すると（パスとクエリを付けても）、
    Cloudflare が https に 301 で転送していた（Vercel のヘッダ（`x-vercel-id`）なし）
  - Rocket Loader は無効のまま。Email Address Obfuscation と Web Analytics の自動挿入は、今の本番（nonce を使った CSP）で有効のまま動いていて、
    Web Analytics のスクリプトには CSP と同じ nonce が付いていた。Workers に切り替えても同じ形のはずなので変えず、V9 で CSP 違反が出ないかを見る。出たら無効にする。
    2026-12-29 の V9 では、cf. でも CSP に止められていなかった（[機能の確認の結果](#機能の確認の結果)）
  - Bot Fight Mode が外形監視（UptimeRobot）を弾かないか確認する。
    外形監視はまだ作っていないので、切り替えのあとで作り、Up になるかで確かめる（本番は今も Cloudflare を通っているので、Bot Fight Mode の効き方は切り替えの前後で変わらない）。
    それまでは、切り替えのあと1時間、`/api/health` とトップを外から1分ごとに GET して確かめる（手順 4）
- 本番用のビルド変数（`NEXT_PUBLIC_APP_BASE_URL=https://neko-and-plant.com`。手順 1 で変える）とシークレットが入っている
- Worker に `ERROR_WEBHOOK_URL` を入れ、V12（エラーの通知が届く）を確かめてある。手順 4 で通知を見るため。
  **済み**（2027-01-01。Worker のシークレットは本番に切り替えても使われる）
- 存在しないお知らせの ID を開かれても、500 とエラーの通知が出ない（Worker の通知が本番の通知になると、外から何度でも通知を飛ばせるため）。
  **済み**（一覧に無い ID は Notion に問い合わせずに 404。[外から起こせる失敗は通知しない](../04-operations/monitoring.md#外から起こせる失敗は通知しない)）。
  2027-01-01 に cf. で確かめた（存在しない ID で 404 の画面が出て、Slack に通知は来なかった）
- プライバシーポリシーの外部サービスに、Cloudflare（サイトの配信と保護・Web Analytics・お問い合わせメールの転送）と
  Notion（お問い合わせフォーム）が載っている。Web Analytics は今の本番でも動いているので、次の develop → main で本番に出す。
  **済み**（2027-01-01。[Cloudflare Web Analytics](../04-operations/analytics.md#cloudflare-web-analytics)）
- Cloudflare Images の無料枠（変換の組み合わせが月 5,000。元の画像と幅の組み合わせを月に1回数える）に収まるかを、写真の数から見積もる。
  超えると新しい写真の変換が `9422` のエラーになって写真が出ないので、超えそうなら有料（1,000 の組み合わせごとに $0.50）にする（[写真の表示](#写真の表示v8)）。
  **済み**（2027-01-01。本番のページ 35 枚（sitemap の 34 と、トップから辿れるプロフィール 1）で、next/image の元の画像は 13 枚、
  srcset に並ぶ（元の画像, 幅）の組み合わせは最大 106。無料枠の月 5,000 の約 2%。形式と画質は数えない（[料金の説明](https://developers.cloudflare.com/images/pricing/)）。
  ブラウザが取るのは画面に合う幅だけなので、実際はもっと少ない。有料にはしない）
- develop を main にマージしてある（`main` に `wrangler.jsonc` と `open-next.config.ts` が入る。Vercel への通常のリリースになる）。
  **済み**（2027-01-01。[#183](https://github.com/yasudaProduct/neko-plant/pull/183) で本番に出した。前後で本番を GET だけで比べ、変わったのは予定したものだけだった）
- **作業中は、手順 2 のマージのほかに main へマージしない**（Vercel と Cloudflare の両方にデプロイが走るため）

**手順**

1. Workers Builds の本番ブランチを `main` に戻す（Settings → Build → Branch control。2-4 で検証のあいだだけ `develop` にしている）。
   これより後は、develop への push ではビルドしない。
   ビルドの変数の `NEXT_PUBLIC_APP_BASE_URL` を `https://neko-and-plant.com` にして main をビルドし（最初のビルドは main 向けの Deploy Hook で始める）、
   `cf.neko-and-plant.com`（Access の内側）で表示を確認する（`workers.dev` は無効にしてある）。
   このときの main の `routes` は cf. だけなので、本番のドメインには触らない。
   cf. ではログインを確かめない（`NEXT_PUBLIC_APP_BASE_URL` を本番にしたので、ログインの戻り先が本番になる）
2. `wrangler.jsonc` の `routes` に本番を足す PR を develop に出してマージし、続けて develop → main の PR をマージする。
   **このマージのあとの Workers Builds のデプロイが切り替えになる**（[公開先](../04-operations/deployment.md#公開先)）。
   **済み**（2027-01-01 の 10:35Z。[#186](https://github.com/yasudaProduct/neko-plant/pull/186)・[#187](https://github.com/yasudaProduct/neko-plant/pull/187)。[切替の結果](#切替の結果2027-01-01)）
   - 本番は**ルート**（`neko-and-plant.com/*`）で足す。Vercel を向いた A レコード（プロキシあり）はそのまま残し、その手前で Worker が答える。
     DNS を変えないので、名前が引けない時間は出ない。Worker は自分の URL に問い合わせないので、Vercel には何も届かない
   - ダッシュボードの Domains & Routes では足さない。ドメインは `routes` が正で、ダッシュボードで足したものは次のデプロイで外れるため
   - **手順 1 より前に、この PR を develop にマージしない。** 本番ブランチが develop のままだと、develop へのマージで本番が切り替わる
     （コードは develop のもの、`NEXT_PUBLIC_APP_BASE_URL` は cf. のままになる）
   - `www` のレコードは無いので、扱わない
   - **最初はカスタムドメインで足そうとして、失敗した**（2027-01-01。[#184](https://github.com/yasudaProduct/neko-plant/pull/184)・[#185](https://github.com/yasudaProduct/neko-plant/pull/185)）。
     main へのマージのあとの Workers Builds のデプロイは、Worker のアップロードまでは通ったが、カスタムドメインを付けるところで
     `Hostname 'neko-and-plant.com' already has externally managed DNS records (A, CNAME, etc). Delete them first or try a different hostname. [code: 100117]`
     で失敗した（09:23Z）。本番は Vercel のままで、マージの前後 15 分に本番を 60 回 GET して、すべて Vercel から 200 だった。
     wrangler は端末でない CI では上書きの指定を付けて送るので、A レコードが置き換わると見ていたが、API が断った
     （ビルドのトークンに DNS の権限が無いためかもしれないが、確かめていない）。
     A レコードを消してから付け直す手もあるが、付くまで名前が引けず、その答えを DNS のキャッシュがしばらく覚えるので、ルートに変えた
3. V1〜V13 のうち、本番で安全にできるもの（ログイン、閲覧、自分のテスト投稿の作成と削除、ヘッダ、ヘルスチェック）を確認する。**済み**（2027-01-01。[切替の結果](#切替の結果2027-01-01)）
4. 1〜2時間、Workers Logs と Webhook の通知を見る。外形監視（UptimeRobot）はまだ無いので、最初の1時間は `/api/health` とトップを外から1分ごとに GET して確かめる。
   外形監視は切り替えのあとで作る（事前の Bot Fight Mode の項目。まだ作っていない）。外からの GET と通知の確認は**済み**（2027-01-01〜03。[切替の結果](#切替の結果2027-01-01)）
5. Search Console でクロールエラーが増えていないか、翌日以降に確認する
6. 翌日以降に、Phase 3 と同じ4ページの TTFB を日本から測り、[速度と制限の確認](#速度と制限の確認) の本番（Vercel）の値と比べる。
   Workers のメトリクスで CPU 時間と起動時間も見る。遅ければ、手元の workerd で CPU のプロファイルを取り、どこで CPU を使っているかを調べる。
   TTFB は**済み**（2027-01-03。Vercel より遅くなかった。[切替の結果](#切替の結果2027-01-01)）。メトリクスはまだ見ていない
7. Gemini の前払いの残高を足したら、Workers で写真を1枚選び、AI 判定の候補が出るかを確かめる
   （Phase 3 では残高切れで確かめられなかった。[機能の確認の結果](#機能の確認の結果)）。
   Phase 4 の切替より前なら cf. で確かめ、そのあいだだけ Supabase の Redirect URL を足し直す。切替のあとなら本番で確かめる。
   2027-01-03 に、既定のモデル `gemini-2.5-flash-lite` が新しい利用者には提供されなくなっていた（HTTP 404）ので、`gemini-3.5-flash-lite` に変えた
   （[#189](https://github.com/yasudaProduct/neko-plant/pull/189)。[AI 判定の API が失敗したとき](../03-architecture/ai-plant-identification.md#api-が失敗したとき)）。本番で候補が出るかは、このあと確かめる

**ロールバック**

Worker の本番のルート（`neko-and-plant.com/*`）を外します。Vercel を向いた A レコードを残してあるので、外すとすぐに Vercel が答えます。
526 が出たら Vercel の証明書が切れているので、A レコードを DNS only に変えて Vercel に取り直させます（ルートのあいだは、Vercel は証明書を取り直せない）。
次に main にマージする前に、`wrangler.jsonc` の `routes` から本番のルートを消します（消さないと、次のデプロイでまたルートが付く）。
手順は [本番を Vercel に戻す](../04-operations/deployment.md#本番を-vercel-に戻すロールバック) にあります。
DB は共通なので、切替後に作られた投稿もそのまま残ります。

移行期間中は main へのマージで **Vercel にもデプロイされ続ける状態を保ち**、ロールバック先が常に最新のコードになるようにします
（そのため、Vercel 側の環境変数も更新し続けます）。

#### 切替の結果（2027-01-01）

| 時刻（UTC） | できごと |
| --- | --- |
| 10:16 | [#186](https://github.com/yasudaProduct/neko-plant/pull/186) を develop にマージ。Workers Builds の本番ブランチは main なので、デプロイはされない |
| 10:33:09 | [#187](https://github.com/yasudaProduct/neko-plant/pull/187)（develop → main）をマージ |
| 10:33:19〜10:35:01 | Workers Builds が main をビルドしてデプロイ（102 秒、成功）。最後に本番のルートが付いた（cf. のカスタムドメインはそのまま） |
| 10:34:43 | 外からの GET で、本番が Vercel から返った最後 |
| 10:35:05 | 外からの GET で、本番が Worker から返った最初 |

- DNS を変えていないので、切り替えのあいだも本番は返り続けた（20 秒ごとの GET で、エラーは無かった）。同じマージで、戻し先の Vercel にもデプロイされた
- 切り替えの前（10:17Z）とあと（10:35Z）に、本番の 22 の URL（トップ、植物、投稿、プロフィール、お知らせ、sitemap など）を GET だけで記録して比べた
  - 変わったのは、`/_headers` が 200 から 404 になったことだけ。Workers では、静的ファイルの `_headers` はヘッダの設定として読まれ、配信されない（Vercel は `public/_headers` をそのまま配っていた）
  - sitemap の 34 の URL は同じ
  - 本番の応答に Worker から返った印（`cf-placement: remote-NRT`・`x-opennext: 1`）が付き、Vercel のヘッダ（`x-vercel-id`）が無くなった
  - セキュリティヘッダ（CSP の nonce・HSTS・`X-Frame-Options` など）が付いている。Cloudflare Web Analytics のスクリプトは CSP と同じ nonce 付きで入り、Google タグも入っている。canonical は本番の URL
  - http は https に 301 で移り、パスとクエリを保つ（事前に有効にした Always Use HTTPS）
- 本番で、ログインとログアウト、自分のテスト投稿の作成と削除を試し、問題なかった（手順 3）
- 切り替えから1時間、`/api/health` を 20 秒ごと、トップを 60 秒ごとに外から GET した（手順 4）。173 回と 58 回、すべて Worker から 200 だった。
  応答時間の中央値は、`/api/health` が 0.51 秒（切り替えの前の 18 分、Vercel）→ 0.60 秒、トップが 0.84 秒 → 1.00 秒。
  この GET は Cloudflare のシカゴの拠点を通るので、日本からの速さではない（日本からの速さは下の「日本からの速さ」）
- 切り替えのあと、Slack に届いたエラーの通知は、AI 判定の HTTP 402（Gemini の前払いの残高切れ。2026-12-29 から）だった（手順 4）。
  投稿の画面は写真を足すたびに AI 判定を呼ぶので、写真を選ぶたびに失敗していた。Vercel には `ERROR_WEBHOOK_URL` を入れていなかったので、
  切り替えで通知が届くようになっただけで、切り替えで起きたエラーではない（[AI 判定の API が失敗したとき](../03-architecture/ai-plant-identification.md#api-が失敗したとき)）

**日本からの速さ（手順 6）**

2027-01-03 の 01:42 に日本から、Phase 3 と同じ4ページを本番だけ 15 回ずつ測りました（単位は ms。TTFB は中央値（最小〜最大）、待ち時間は中央値）。
手元からのアクセスは Cloudflare の SJC（サンノゼ）に着き、Worker は 60 回とも東京の近くで動きました（`cf-placement: remote-NRT`。すべて 200）。
比べる Vercel の値は、[速度と制限の確認](#速度と制限の確認) の 12-29 18:23 の本番です（そのときも本番は SJC に着いていた）。

| ページ | Workers の TTFB | Vercel の TTFB | Workers の待ち時間 | Vercel の待ち時間 | 差（TTFB / 待ち時間） |
| --- | --- | --- | --- | --- | --- |
| `/` | 823（675〜1783） | 895（689〜1173） | 554 | 623 | −72 / −69 |
| `/plants` | 711（623〜1727） | 787（643〜1591） | 436 | 515 | −76 / −79 |
| `/plants/27` | 672（612〜887） | 783（645〜904） | 412 | 518 | −111 / −106 |
| `/posts/15` | 840（670〜1020） | 812（641〜1084） | 530 | 550 | +28 / −20 |

- **目安（Vercel より遅くならないこと）を満たした**。Workers と Vercel を比べるときに見る待ち時間は、4ページとも 0.02〜0.11 秒短かった
- `/posts/15` の TTFB だけ 0.03 秒遅いが、TTFB には拠点までの接続の違いが入り、0.1 秒より小さい差は測るたびの揺れに埋もれる
- Workers のメトリクス（CPU 時間と起動時間）は、まだ見ていない

### Phase 5: 後片付け（0.5日。切替の2〜4週間後）

- `workers_dev` と、不要ならプレビュー URL を無効にする（canonical は本番 URL を指しているが、`*.workers.dev` で本番と同じ内容が見える状態は残さない）
- 本番の入口を決め直す（Phase 4 で、本番はルートにして Vercel を向いた A レコードを残した）。ルートのまま使うなら、A レコードの行き先を
  どこにも繋がらない決まりのアドレス `192.0.2.0`（プロキシあり）に書き換える（消さずに書き換えるので、名前が引けない時間は出ない。
  [Cloudflare の文書](https://developers.cloudflare.com/workers/configuration/routing/custom-domains/)）。
  カスタムドメインに移すなら、A レコードを消してから付けることになり、付くまで名前が引けない（Phase 4 の手順 2）
- `package.json` の `vercel-build` を削除する。`.gitignore` の `.vercel` も削除する
- Prisma の生成物の差し替え（P9）は残す。Node.js 用の生成物は、開発とテスト（`next dev`・Vitest・E2E のシード）で使い続ける
- 4.5MB 上限を前提にしたコメントを直す（D14）。`MAX_PROCESSED_IMAGE_SIZE`（4MB）の値は変えず、理由を書き換える
- 検証用サブドメインと Cloudflare Access のアプリを削除する。`wrangler.jsonc` の `routes` から cf. を外し、
  カスタムドメインを付けたときにできた cf. の証明書（SSL/TLS → Edge Certificates）も消す（カスタムドメインを外しても、証明書は残るため）。Supabase Auth の検証用 Redirect URL は Phase 3 のあとに削除する
  （AI 判定の確認のために足し直していたら、ここで削除する）
- Vercel のプロジェクトを削除し、プランを解約する
- 下記のドキュメントを更新し、本書を `99-archive/` へ移す
- 次の作業（モノレポ化。[api-plan.md](./api-plan.md#3-モノレポ化)）へ進む

| ドキュメント | 更新内容 |
| --- | --- |
| [deployment.md](../04-operations/deployment.md) | 構成表、ビルド、ブランチ運用の図、リリース前チェックリスト（「Vercel 側にも設定した」）、本番の環境変数の置き場 |
| [monitoring.md](../04-operations/monitoring.md) | Search Console の手順の「Vercel の環境変数」（ログの確認先は、Phase 4 の切替のあとで直した） |
| [overview.md](../03-architecture/overview.md) | 技術スタック、構成図、4.5MB の記述 |
| [storage.md](../03-architecture/storage.md) | 直接アップロードの理由 |
| [database.md](../04-operations/database.md) | `getPrisma()` の2つの経路（Node.js と Hyperdrive）。Prisma 7 と `prisma.config.ts` は 1-1 で、生成物の分け方（P9）は 2-3 で記載する |
| [setup.md](../02-development/setup.md) / `.env.example` | `.dev.vars`、Hyperdrive の `localConnectionString` |
| [commands.md](../02-development/commands.md) | `preview` / `deploy` / `upload` / `cf-typegen`、`vercel-build` の削除 |
| `README.md` / `CLAUDE.md` | 技術スタック、「Vercelのボディ上限」の記述 |

## 5. 環境変数の置き場

`NEXT_PUBLIC_*` は**ビルド時に値が埋め込まれる**ため、実行時のシークレットに入れても効きません。

| 変数 | ビルド時 | 実行時 | 備考 |
| --- | --- | --- | --- |
| `NEXT_PUBLIC_APP_BASE_URL` | ✓ | | 検証環境と本番で値が違う |
| `NEXT_PUBLIC_SUPABASE_URL` / `NEXT_PUBLIC_SUPABASE_ANON_KEY` | ✓ | | |
| `NEXT_PUBLIC_GOOGLE_ANALYTICS_ID` | ✓ | | |
| `DATABASE_URL` | ✓ | | ビルド時の sitemap の事前生成だけで使う。実行時は Hyperdrive |
| `NOTION_API_KEY` / `NOTION_DATABASE_ID` | ✓ | ✓（シークレット） | ビルド時の sitemap と、実行時の `/news` |
| `SUPABASE_SERVICE_ROLE_KEY` | | ✓（シークレット） | |
| `GEMINI_API_KEY`（`OPENAI_API_KEY`） | | ✓（シークレット） | |
| `ERROR_WEBHOOK_URL` | | ✓（シークレット） | |
| `AI_PROVIDER` / `AI_PLANT_ID_MODEL` / `AI_IDENTIFY_RATE_LIMIT_*` | | ✓（変数） | |
| `GOOGLE_SITE_VERIFICATION` | | ✓（変数） | 消すと Search Console の所有権確認が外れる |
| `DIRECT_URL` | | | 不要（`prisma.config.ts` で CLI だけが使う） |

実行時の値は `wrangler secret put <名前>` か、ダッシュボードの Worker の設定から登録します。
`nodejs_compat` と新しい `compatibility_date` の組み合わせで、これらは `process.env` から読めます（コードの変更は不要）。
`wrangler.jsonc` に `keep_vars: true` を置いたので、ダッシュボードで登録した変数（シークレットでないもの）もデプロイで消えません（2-3）。

**`.env` のファイルは Worker に埋め込まれます。** OpenNext はビルドのときに `.env`・`.env.production`・`.env.local`・`.env.production.local` の中身を
Worker に入れ、実行時の変数が無いものに使います。Workers Builds のチェックアウトにはこれらのファイルが無い（`.gitignore`）ので問題になりませんが、
手元からデプロイすると `.env.local` の値が入ります。デプロイは Workers Builds だけで行います。

## 6. リスクと対策

| リスク | 影響 | 対策 |
| --- | --- | --- |
| Worker の起動が上限（1秒）を超える | デプロイできない | Phase 0 で測った。Worker は非圧縮 14.9 MiB（上限 64 MiB。Next.js 16.5.1 と P9 の形では 13.2 MiB）、起動の CPU 時間はローカルで約 280 ms。デプロイ時に Wrangler が出す `startup_time_ms` を見て、増えてきたらグローバルスコープでの初期化を減らす（Prisma の `compilerBuild = "small"` で Wasm を約半分にする手もある）。Workers Builds の最初のデプロイ（2026-12-27）では、Worker は 13,806 KiB（gzip 3,312 KiB）、起動時間は 166 ms だった |
| Prisma の生成物が Workers で動かない | Worker の上で最初のクエリから失敗する。ビルドは通るので気づきにくい | Workers 用のビルドのときだけ Workers 用の生成物に差し替える（P9。2-3）。PoC の `preview` で主要ページと Server Action が動くことを確かめた。CI で OpenNext のビルドを workerd の上で動かして、毎回確かめる（Phase 3 の「CI への追加」） |
| Turbopack の追跡が広がりすぎる（Next.js 16.3 以降で Wasm を読み込むとき） | Worker が 58 MiB に膨らむ（上限 64 MiB）。Vercel では Function の上限を超える | Vercel は Node.js 用の生成物のままにし、Workers 用のビルドだけ追跡から除外する（P9）。Worker の大きさを CI で確かめる（2-3 で入れた。圧縮前で 20 MiB を超えたら失敗）。Next.js に報告し、直ったら除外を外す |
| Next.js 16 で Turbopack が既定のビルドになる | 本番の表示や動作が webpack のときと変わる | 1-5 を単独の PR にし、CI と Vercel のプレビュー・本番で確かめる（2026-12-18 に本番に出し、確かめた） |
| Prisma のクライアントをリクエスト間で共有してしまう | 本番で断続的にクエリが失敗する | Phase 1-2 で呼び出しを `getPrisma()` に一本化し、Phase 2-3 で Workers 用の経路を足す。Workers で context が取れないときはエラーにする |
| core の切り出し（Phase 1-2）で動作が変わる | 認可の漏れ、表示の崩れ | ドメインごとに PR を分け、既存のユニットテストと E2E を通す。認可は core の中で行い、core のテストで確かめる |
| Prisma 8 の正式版が出て、7 系の保守が終わる | 依存の脆弱性に対応できなくなる | 8 は ORM の操作方法から変わるので、正式版が出たら 7 系の保守期間と移行手順を確認して別に計画する（P7） |
| Hyperdrive のクエリキャッシュで古い値が返る | いいね数などが更新されない、ヘルスチェックが嘘をつく | キャッシュを無効にして作成する（Phase 2-2） |
| レスポンス後の処理が打ち切られる | エラー通知が届かない | `after()` に載せる（Phase 1-3）。V12 で、Worker から通知が届くことを確かめた（2027-01-01） |
| キャッシュの設定漏れ | お知らせや sitemap が更新されない、投稿が一覧に出ない | V4・V6・V7 で確認する |
| Cloudflare の機能が HTML を書き換える | CSP 違反で GA などが止まる | Rocket Loader は無効。Email Obfuscation と Web Analytics の自動挿入は今の本番で CSP 違反なく動いている（P4）。V9 で確認し、違反が出たら無効にする（Phase 4） |
| 手元から Worker をデプロイする | `.env.local` の値が Worker に埋め込まれる | `deploy` / `upload` のスクリプトを置かず、デプロイは Workers Builds だけで行う（2-3・[5](#5-環境変数の置き場)） |
| Workers Builds のトークンの権限が広い | トークンが漏れると、Workers 以外（R2・KV・Queues・メールのルーティングなど）まで操作される | トークンは Cloudflare の中だけで使い、GitHub には置かない。デプロイに要る権限（Workers のスクリプト・ルート、D1、Hyperdrive、R2 など）に絞るかを Phase 5 までに決める。絞るなら、絞ったあとにビルドとデプロイが通ることを確かめる（2-4） |
| `next/image` の最適化がキャッシュされない | 画像の表示が遅くなる。変換の数は「元画像と設定の組み合わせを月に1回」なので料金は増えない | V8 で 1 枚 1〜2 秒かかったので、Worker の入口で変換の結果を Cache API に 4 時間置くようにした（Phase 3。[写真の表示](#写真の表示v8)）。2026-12-29 に、2回目からキャッシュから返る（0.6 秒台）ことを cf. で確かめた |
| Cloudflare Images の無料枠を超える | 新しい写真の変換が `9422` のエラーになり、写真が出ない | 月 5,000 の組み合わせに収まるかを Phase 4 の前に見積もり、超えそうなら有料にする |
| 本番をルートで公開している（Phase 4） | Worker から自分のサイトの URL を `fetch()` すると、Worker ではなく A レコードの行き先（Vercel）に届く | 自分の URL に問い合わせない作りを保つ（[公開先](../04-operations/deployment.md#公開先)）。Phase 5 で入口を決め直す |
| 静的アセットにセキュリティヘッダが付かない | `nosniff` などが抜ける | `public/_headers`（Phase 2-3）。V10 で確認する |
| 検証環境が本番 DB を使う | テストデータが本番に残る | Cloudflare Access で閉じ（`workers.dev` とプレビュー URL も無効）、検証用アカウントだけで操作して後で消す |
| デプロイ直後に古いタブの Server Action が失敗する | 投稿などが1回失敗する | Vercel でも Skew Protection を使っていなければ今と同じ。OpenNext の `skewProtection` は実験扱いなので、今回は入れない |
| Next.js 15 のセキュリティ修正が終わる（2027-01-31）、OpenNext が 15.5 系のサポートを外す | 脆弱性に対応できなくなる。Next.js の更新が先に必要になる | 移行の前に Vercel のまま Next.js 16 に上げる（1-5。2026-12-13 に決定。OpenNext の対象は 16.4.5 以上）。2026-12-18 に 16.5.2 を本番に出した |
| Cloudflare が Next.js の実行方式の軸足を vinext に移す | OpenNext の更新や、新しい Next.js への対応が遅れる | 新しいアプリには vinext が勧められている（2026-12 時点）。移行は PoC で動いた OpenNext で進め、vinext は移行が終わってから評価する |
| ログの保持期間が Vercel と違う | 障害の調査期間が変わる | Workers Logs の保持期間は7日（Phase 0 で確認）。切替のときに [monitoring.md](../04-operations/monitoring.md) に書く |

## 7. 工数の目安

| フェーズ | 工数 | 本番への影響 |
| --- | --- | --- |
| Phase 0 事前確認と PoC | 0.5〜1日 | なし |
| Phase 1 両対応の変更 | 5〜9日（うち 1-2 の core の切り出しが 3〜5日、1-5 の Next.js 16 への更新が 1〜2日） | Vercel のまま通常のリリース |
| Phase 2 Cloudflare 側の構築 | 1〜1.5日（Prisma の生成物の差し替えを含む） | なし（`cf` のレコードと Worker が増えるだけ。DNS の移管は要らなかった。2-1） |
| Phase 3 検証 | 1〜2日 | 本番 Supabase の Redirect URL に一時的に追加 |
| Phase 4 本番の切替 | 0.5日 + 監視 | **切替**（2027-01-01）。Worker のルートを外すだけで戻せる |
| Phase 5 後片付け | 0.5日 | 切替の2〜4週間後 |

合計で作業 **9〜15日**、Vercel の削除までの期間を含めると **約1か月半**です。

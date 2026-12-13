# Vercel → Cloudflare Workers 移行計画

> **ステータス: 進行中（2026-12 に再開）**。現行のデプロイ構成は [../04-operations/deployment.md](../04-operations/deployment.md) です。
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
| ロールバック | DB が共通なので、**DNS を Vercel に戻すだけ**で戻せる。安定するまで Vercel プロジェクトは消さない |

### 今回やらないこと

- Next.js 16 への更新（OpenNext は 15.5 系と 16.4.5 以上の両方をサポートしているので、移行後に別で行う）。
  **ただし Next.js 15 のセキュリティ修正は 2027-01-31 まで**（[Support Policy](https://nextjs.org/support-policy)）なので、
  移行がそれより後にずれ込むと 15 のまま修正が出なくなる。16 に上げるのを移行の前にするか後にするかは、別に判断する（2026-12 に調査中）
- 投稿画像の R2 への移行、DB の D1 化
- middleware を Node.js ランタイム（`runtime: "nodejs"`）に変えること。OpenNext ではこれが実験扱いのため、今の Edge middleware のまま移す
- API の Worker、モノレポ化（npm workspaces）、Expo アプリ。どれも本書の移行が終わってから進める（[api-plan.md](./api-plan.md)・[mobile-app-plan.md](./mobile-app-plan.md)）。
  ただし業務ロジックを `src/core/` に切り出す作業は、Vercel のまま進められるので Phase 1-2 に含める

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
| 本リポジトリの Next.js | 15.5.28 は**アダプタの対象から外れた**。2026-11 のセキュリティリリースの 15.5.29 に上げる（[#137](https://github.com/yasudaProduct/neko-plant/pull/137)） | 同上 |
| Next.js 15 で Prisma 7 を使うときのビルド | **`next build --turbopack` が必要**。webpack は Workers 用の生成物が読み込む `query_compiler_fast_bg.wasm?module` を扱えない | PoC（[P9](#prisma-の生成物について2026-12-11-に確認)）。OpenNext のドキュメントにも同じ記載 |
| Next.js 15 のサポート | セキュリティ修正は **2027-01-31 まで**（当初の 2026-10-21 から延長された） | [Support Policy](https://nextjs.org/support-policy) |

Cloudflare の制限値と料金は、2026-12-12 に公式ドキュメントで確かめました（[Phase 0 の結果](#phase-0-の結果2026-12-12)）。

## 2. Vercel 依存の棚卸し

コードと設定を洗い出した結果です。「対応」の列は、後述のどのフェーズで扱うかを示します。

| # | 箇所 | 現状 | Cloudflare での問題 / 扱い | 対応 |
| --- | --- | --- | --- | --- |
| D1 | `src/lib/prisma.ts` | モジュールスコープの `PrismaClient` シングルトン（Rust エンジン） | **Workers ではリクエストをまたいでソケットを使い回せない**。リクエストごとにクライアントを作り、driver adapter（`pg`）経由で Hyperdrive に繋ぐ必要がある | Phase 1・2 |
| D2 | `prisma/schema.prisma` の generator | 1-1 で Prisma 7 の `prisma-client` に変更済み。`runtime` は既定の `nodejs` | **今の生成物は Workers で動かない**（クエリコンパイラの Wasm を実行時にコンパイルするため）。PoC の結果、**アプリは Workers 用の生成物（`runtime = "cloudflare"`）だけを使い、Node.js 用の生成物は tsx と Playwright のためだけに残す**と決めた。Workers 用の生成物も、Turbopack でビルドすれば Node.js で動く（[P9](#prisma-の生成物について2026-12-11-に確認)） | Phase 1（1-6） |
| D3 | `next/image`（15ファイル） | Vercel の画像最適化。`formats: avif/webp`、Supabase Storage を `remotePatterns` で許可 | Cloudflare Images の `IMAGES` バインディングに置き換える（コード変更なし、設定のみ）。**バインディングの応答は自動ではキャッシュされない**ので、同じ画像を毎回変換しないようにキャッシュの仕方を決める（P2・P8） | Phase 2 |
| D4 | キャッシュ | `unstable_cache`（Notion のお知らせ、1時間）、`sitemap.ts` の `revalidate = 3600`、`revalidatePath` 14箇所 | OpenNext のキャッシュ（R2 / D1 / キュー）を設定しないと、再検証が効かないか古いまま残る | Phase 2 |
| D5 | `src/lib/report-error.ts` | 1-3 で通知を `after()` に載せ替え済み（`after()` が使えないときはその場で送る） | Workers はレスポンス後に `waitUntil` へ渡していない処理を打ち切ることがある。OpenNext は Workers の `waitUntil` を Next.js に渡すので、`after()` のまま動く見込み。Workers で通知が届くかは V12 で確かめる | Phase 3 |
| D6 | `src/lib/notion.ts` | 1-4 で通信を標準の fetch に変更済み（`@notionhq/client` 2.3.0。fetch は関数で包んで渡す。[1-4](#1-4-notion-クライアントに標準の-fetch-を渡すd6)） | 通信には `node-fetch` を使わなくなったが、Notion クライアントが読み込み時に `require` する。**PoC で問題ないことを確かめた**（Worker の上で、読み込みも、包んだ fetch での送信も動いた） | 済み |
| D7 | `src/lib/supabase/middleware.ts` | `Buffer` と `crypto.randomUUID()` で CSP nonce を生成 | `nodejs_compat` で動く想定。Phase 3 で nonce 付き CSP の動作を確認する | Phase 3 |
| D8 | `next.config.ts` の `headers()` | HSTS などのセキュリティヘッダを全パスに付与 | **Workers の静的アセット（`/_next/static/*` や `public/`）は Worker を通らずに配信される**ため `headers()` が効かない。`public/_headers` で同じヘッダを付ける | Phase 2 |
| D9 | ビルド | `npm run vercel-build`（`prisma generate && next build`）。ビルドは webpack | `opennextjs-cloudflare build`。`postinstall` の `prisma generate` はそのまま使える。Next.js 15 では **Turbopack でのビルドが必要**（D2）なので、Vercel のビルドも先に切り替える | Phase 1（1-5）・2 |
| D10 | デプロイ | Vercel の Git 連携（main → 本番、その他 → プレビュー） | Workers Builds（Cloudflare の Git 連携）か GitHub Actions に置き換える | Phase 2 |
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

## 4. フェーズ別の作業

### Phase 0: 事前確認と PoC（0.5〜1日）

> **結果: 2026-12-12 に PoC を行い、Go の条件をすべて満たしたので移行を進めます。** 結果は「[Phase 0 の結果](#phase-0-の結果2026-12-12)」に、
> Prisma の生成物の分け方（P9）は「[Prisma の生成物について](#prisma-の生成物について2026-12-11-に確認)」にまとめています。
> P3・P4・P5 は、ダッシュボードで確かめる項目が残っています。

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
| P4 | **`neko-and-plant.com` は既に Cloudflare のプロキシを通っている**（`cf-ray` ヘッダーがあり、名前が Cloudflare のアドレスに解決される）。ネームサーバー、レコードの一覧、SSL/TLS の設定はダッシュボードで確かめ、その結果で [Phase 2-1](#2-1-アカウントと-dns) の手順を書き直す |
| P5 | 未確認（ダッシュボードで確かめる）。Cloudflare の Supabase 向けの手順は、プールを通さない **Direct connection** の接続文字列を勧めている。Direct connection は IPv6 だけなので、IPv4 アドオンの有無と、Hyperdrive から繋がるかを確かめる |
| P6 | 下の表。この調査環境は米国にあり（Cloudflare の `ORD`、Vercel のエッジは `cle1`）、東京の Function まで往復しているので、**日本からの値ではない**。日本からの基準値は Phase 3 の前に取り直す |
| P7 | 2026-12-06 に確認済み（7.10.1 で進める） |
| P8 | **使える**。Cloudflare の外にある画像（Supabase Storage の公開 URL）も変換でき、料金は P2 と同じ数え方。ただし、変換元を絞る許可リストは `/cdn-cgi/image/` の URL にしか効かない。詳しくは [api-plan.md の §4](./api-plan.md#4-画像) |
| P9 | **アプリは Workers 用の生成物1つにする（案B）と決めた**。「[Prisma の生成物について](#prisma-の生成物について2026-12-11-に確認)」 |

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

**判断: アプリは Workers 用の生成物1つにする（案B）。** generator は次の2つにします。

| generator | `runtime` | 出力先 | 使う場所 |
| --- | --- | --- | --- |
| `client` | `cloudflare` | `src/generated/prisma`（今と同じ。import 先も変わらない） | アプリ全体（Vercel・Workers・`next dev`・Vitest） |
| Node.js 用 | `nodejs` | 別の場所（例: `src/generated/prisma-node`） | tsx と Playwright から DB に触る `scripts/e2e-seed.ts`・`e2e/plant-page.test.ts` だけ |

- Worker が gzip で 1.7 MiB 小さく、起動時間に効く
- アプリのコードが読み込む生成物が1つなので、実行環境で切り替える処理が要らない
- 2つ書く案でも、アプリが Workers 用の生成物を読み込む以上、webpack ではビルドできない。どちらの案でも Turbopack への切り替えが要るので、2つ書く利点が残らない

当初の2つ目の候補（ビルドの種類で読み込む先を差し替える）で心配していた「ビルド中の sitemap の事前生成が失敗する」は、Turbopack でビルドすれば起きません。
Vercel のビルドを Turbopack にする変更と、アプリの生成物を切り替える変更は Phase 1 で入れ、Vercel の本番で確かめてから Phase 2 に進みます
（[1-5](#1-5-ビルドを-turbopack-に切り替えるd9)・[1-6](#1-6-アプリの-prisma-の生成物を-workers-用にするd2)）。

### Phase 1: Vercel のまま入れる「両対応」の変更（4〜7日、PR を分ける）

すべて **Vercel 上でも動く変更**です。1つずつ本番に出して、問題がないことを確認してから次へ進みます。

1-1 を最初に行います。1-2 は core の型が Prisma 7 の生成物に依存するので 1-1 の後にし、変更が大きいのでドメインごとに PR を分けます。
1-3 と 1-4 は小さく独立しているので、どこで入れてもかまいません。
1-5 と 1-6 は Phase 0 の PoC の結果で足したものです。どちらも小さく PoC で確かめた変更なので、1-2 より先に 1-5 → 1-6 の順で行います。

> **進み具合**: 1-1・1-3・1-4 は [#136](https://github.com/yasudaProduct/neko-plant/pull/136) で本番に出しました（2026-12-12）。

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

業務ロジックを `src/core/` に切り出し、Server Actions（`src/actions/*.ts`、`src/app/**/actions.ts`）を
「ログインユーザーの取得 → core の呼び出し → `revalidatePath` と `ActionResult` への変換」だけの薄い層にします。
core はモノレポ化のときに `packages/core` へ移し、API の Worker からも使います。
**core の設計ルール（`next/*` を import しない、受け取るのは db・認証済みユーザー・入力値だけ、など）は
[api-plan.md の §2](./api-plan.md#2-core-の設計ルール) が正**です。ここには書き写しません。

**D1 との関係**: core は db を引数で受け取るので、「リクエストごとにクライアントを作る」かどうかは呼び出し側だけの問題になります。
呼び出し側は `getPrisma()`（`src/lib/prisma.ts`）で db を取得して core に渡します。この段階の `getPrisma()` は今のシングルトンを返すだけで、
Workers 用の経路は Phase 2-3 で足します。

**PR の分け方**（ドメインごと。どれも動作は変えない）

| PR | 対象 |
| --- | --- |
| 1-2a | 土台: `src/core/` の雛形（ドメインエラーと結果の型、認証済みユーザーの型）、ESLint のルール、`getPrisma()`。小さい猫種（`neko-action.ts`）で形を決める |
| 1-2b | 投稿（`post-action.ts`）: 一覧・検索・詳細・作成・削除・いいね、共存実績の集計 |
| 1-2c | 植物（`plant-action.ts`、`plant-name-query.ts`）と AI 判定（`plant-identification-action.ts`） |
| 1-2d | ユーザー・猫（`user-action.ts`、`user-data.ts`）、退会（`settings/account/actions.ts`） |
| 1-2e | 管理（`admin/actions.ts`、`/admin` のページ）、残りの Prisma の直接呼び出し（`sitemap.ts`、`api/health`）。`src/lib/prisma.ts` の default export を削除する |

- 移行中は `src/lib/prisma.ts` の default export（シングルトン）と `getPrisma()` を並べて残し、1-2e で default export を消す。
  `scripts/e2e-seed.ts`・`e2e/plant-page.test.ts` は、1-6 で Node.js 用の生成物を使う別のモジュールに移っているので、ここでは触らない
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

#### 1-5. ビルドを Turbopack に切り替える（D9）

`package.json` の `build` と `vercel-build` を `next build --turbopack` にします。Workers 用の Prisma の生成物（1-6）を
webpack はビルドできないので、Vercel のビルドも先に Turbopack に揃えます。開発（`npm run dev`）と E2E（Playwright が `npm run dev` を起動する）は既に Turbopack です。

- Next.js 15.5 では、Turbopack でのビルドは **beta**（16 で標準になった）。単独の PR にして、Vercel の本番で問題がないことを確かめてから 1-6 に進む
- `next.config.ts` に webpack の設定は無いので、設定の移し替えは要らない
- CI の build ジョブ（`pull_request.yml`）も `npm run build` を使うので、一緒に Turbopack になる
- **確認**: CI が通ること。ビルドの出力で、ページごとの扱い（`○` / `ƒ`、sitemap の再生成の間隔）が webpack のときと変わらないこと。
  Vercel のプレビューと本番で、主要ページ・ログイン・投稿・いいね・画像の表示が動くこと
- Next.js 16 では Turbopack が標準のビルドになる。16 への更新を先に行う場合、この項目はそちらに含まれる（時期は「今回やらないこと」のとおり別に判断する）

#### 1-6. アプリの Prisma の生成物を Workers 用にする（D2）

PoC で決めた分け方（[P9](#prisma-の生成物について2026-12-11-に確認)）を入れます。1-5 が本番で問題ないと分かってから行います。

- `schema.prisma` の generator `client` に `runtime = "cloudflare"` を足す。出力先（`src/generated/prisma`）と import 先は変わらない
- Node.js 用の generator を別の出力先（例: `src/generated/prisma-node`）に足し、`.gitignore` にも加える。
  tsx と Playwright から DB に触る `scripts/e2e-seed.ts` と `e2e/plant-page.test.ts` は、アプリ用の `src/lib/prisma.ts` ではなく、こちらを使う小さなモジュールに移す
- Vercel では、Turbopack が Wasm をファイルとして同梱し、Function の中で読み込む。PoC の `next start` で動き、ビルドの出力の `.nft.json`（Vercel が Function に含めるファイルの一覧）に Wasm が入ることも確かめた
- `npm run db:pull` は、2つの生成物を両方作り直す
- **確認**: CI（ユニットテスト、E2E。シードは Node.js 用の生成物を通る）。Vercel のプレビューと本番で、DB を読むページ・投稿・いいね・削除、
  既存と同じ名前の植物の追加（一意制約のエラーの扱い）が動くこと
- [database.md の「Prisma の構成」](../04-operations/database.md#prisma-の構成)を更新する

### Phase 2: Cloudflare 側の環境構築（1日）

#### 2-1. アカウントと DNS

> **2026-12-12 の PoC で、`neko-and-plant.com` は既に Cloudflare のプロキシを通って Vercel に届いていると分かりました（P4）。**
> 下の手順 1・2 は、ゾーンがまだ Cloudflare に無い前提で書いたものです。P4 でネームサーバー、レコードの一覧、SSL/TLS の設定を確かめてから書き直します。

1. Cloudflare アカウントを作り、Workers Paid を契約する（P1。無料プランでは SSR が CPU 時間の上限に収まらない）
2. **DNS を先に Cloudflare に移す（向き先は Vercel のまま）**
   - ゾーン `neko-and-plant.com` を追加し、既存のレコードをすべて取り込む（P4 で確認した MX / TXT を漏らさない）
   - Vercel を向いているレコードは **DNS only（グレーの雲）** にする。Cloudflare のプロキシを通すと、Vercel の証明書の発行と更新を妨げる
   - レジストラでネームサーバーを Cloudflare に変える。反映に時間がかかるので、本番の切替の**1週間前**までに済ませる
3. 検証用のサブドメイン（例: `cf.neko-and-plant.com`）を用意し、**Cloudflare Access で自分だけが入れるようにする**。
   検索エンジンへの露出と、本番 DB を使う環境を第三者に触られることを防ぐ

#### 2-2. リソースの作成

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

#### 2-3. リポジトリへの追加

- `devDependencies` に `@opennextjs/cloudflare` と `wrangler` を追加する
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
- `src/lib/prisma.ts` の `getPrisma()`（Phase 1-2 で導入）に Workers 用の経路を足す（D1）

  ```ts
  // src/lib/prisma.ts（Phase 2 完了時点の案）
  const omit = { auth_users: { encrypted_password: true, /* ...今と同じ... */ } } as const;

  let nodeClient: PrismaClient | undefined;
  const requestClients = new WeakMap<object, PrismaClient>();

  export function getPrisma(): PrismaClient {
      const cf = getCloudflareContextOrNull();
      if (!cf) {
          // next dev / Vitest / ビルド時の sitemap 事前生成 / 移行期間中の Vercel
          // （tsx と Playwright は、Node.js 用の生成物を使う別のモジュールを使う。1-6）
          return (nodeClient ??= new PrismaClient({
              adapter: new PrismaPg(pgPoolOptions(process.env.DATABASE_URL)), // 1-1 と同じ
              omit,
          }));
      }
      // Workers ではソケットをリクエスト間で共有できないため、リクエスト(ctx)ごとに作る。
      // PrismaClient は Node.js の経路と同じ Workers 用の生成物（P9。1-6 で入れる）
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

**推奨: Workers Builds（Cloudflare の Git 連携）**。Vercel と同じく「main を本番、それ以外のブランチをプレビュー URL」にでき、
GitHub に Cloudflare の API トークンを置かずに済みます。

| 設定 | 値 |
| --- | --- |
| 本番ブランチ | `main` |
| ビルドコマンド | `npx opennextjs-cloudflare build` |
| デプロイコマンド | `npx opennextjs-cloudflare deploy` |
| 本番以外のブランチ | `npx opennextjs-cloudflare upload`（プレビュー URL を発行する） |

アプリのデプロイと DB の反映（`supabase-deploy.yml`）の順序を制御したくなったら、GitHub Actions で
`supabase db push` → `opennextjs-cloudflare deploy` を `needs:` で繋ぐ方式に移します。今の「どちらが先でも壊れないように作る」
という方針のままなら、Workers Builds で十分です。

**プレビューの注意**: プレビュー URL のバージョンは本番と**同じバインディング**（R2・D1・Hyperdrive の先の本番 DB）を使います。

### Phase 3: 検証（1〜2日）

`cf.neko-and-plant.com`（Cloudflare Access の内側）に、`NEXT_PUBLIC_APP_BASE_URL=https://cf.neko-and-plant.com` でビルドしたものを出して確認します。

> **本番の Supabase への変更**: Google ログインを検証するには、Supabase Auth の Redirect URLs に
> `https://cf.neko-and-plant.com/auth/callback` を追加する必要があります。**本番の Supabase の設定変更なので、実施前に確認を取ります**。
> 検証が終わったら削除します。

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
| V8 | `next/image` が AVIF / WebP で返る（レスポンスの `Content-Type`） | `IMAGES` バインディング |
| V9 | ブラウザのコンソールに CSP 違反が出ず、GA4 が計測される | nonce の受け渡し（D7） |
| V10 | HTML と `/_next/static/*` の両方にセキュリティヘッダが付いている | `public/_headers`（D8） |
| V11 | `/api/health` が 200。Hyperdrive の接続先を誤らせると 503 になる | ヘルスチェックが本当に DB を見ているか |
| V12 | わざとエラーを起こして `ERROR_WEBHOOK_URL` に届く | `after()`（D5） |
| V13 | 404 / エラーページ、`/robots.txt`、`/manifest.webmanifest` | |

#### 速度と制限の確認

- P6 と同じページの TTFB を Vercel と比べる。目安は **Vercel より遅くならないこと**。
  P6 は米国から測った値なので、両方とも日本から測り直して比べる（Vercel の Function は既に東京にあるので、速くなることは期待しない）
- Workers のメトリクスで、リクエストあたりの CPU 時間が上限に対して十分に小さいか
- Supabase 側の接続数（Hyperdrive のプールの上限が、Supabase のプランの最大接続数に収まっているか）

#### CI への追加

`pull_request.yml` に `opennextjs-cloudflare build` のジョブを足し、Worker のバンドルが作れなくなる変更を PR の段階で止めます。
`opennextjs-cloudflare preview` に対して Playwright の `@public` タグを流すジョブは、実行時間を見てから追加するかを決めます
（今の E2E は `next dev` に対して流しているので、Workers のランタイム固有の問題は拾えません）。

### Phase 4: 本番の切替（0.5日 + 監視）

**事前**

- Phase 2-1 の DNS 移管が終わっていて、レコードの TTL を短くしてある
- Cloudflare のゾーン設定
  - SSL/TLS を **Full (strict)** にする
  - **Rocket Loader と Email Address Obfuscation を無効にする**。どちらも HTML にスクリプトを差し込み、nonce を使った CSP に違反する
  - Cloudflare Web Analytics の自動挿入を使わない（同じく CSP に違反する）
  - Bot Fight Mode が外形監視（UptimeRobot）を弾かないか確認する
- 本番用のビルド変数（`NEXT_PUBLIC_APP_BASE_URL=https://neko-and-plant.com`）とシークレットが入っている
- **作業中は main へマージしない**（Vercel と Cloudflare の両方にデプロイが走るため）

**手順**

1. 本番の Worker をデプロイし、カスタムドメインを付ける前に `workers.dev` の URL で表示を確認する
2. Workers のカスタムドメインに `neko-and-plant.com`（`www` があればそれも）を追加する。Vercel を向いている既存のレコードと衝突するので、
   置き換える（削除が必要な場合は、削除から追加までを続けて行い、名前解決できない時間を短くする）
3. V1〜V13 のうち、本番で安全にできるもの（ログイン、閲覧、自分のテスト投稿の作成と削除、ヘッダ、ヘルスチェック）を確認する
4. 1〜2時間、Workers Logs と Webhook の通知、UptimeRobot を見る
5. Search Console でクロールエラーが増えていないか、翌日以降に確認する

**ロールバック**

Workers のカスタムドメインを外し、Vercel 向けのレコードを DNS only で戻します。
DB は共通なので、切替後に作られた投稿もそのまま残ります。
今は Vercel 向けのレコードもプロキシを通っているので（P4）、戻す先の設定は Phase 2-1 で書き直すときに決め、切替の前に記録しておきます。

移行期間中は main へのマージで **Vercel にもデプロイされ続ける状態を保ち**、ロールバック先が常に最新のコードになるようにします
（そのため、Vercel 側の環境変数も更新し続けます）。

### Phase 5: 後片付け（0.5日。切替の2〜4週間後）

- `workers_dev` と、不要ならプレビュー URL を無効にする（canonical は本番 URL を指しているが、`*.workers.dev` で本番と同じ内容が見える状態は残さない）
- `package.json` の `vercel-build` を削除する。`.gitignore` の `.vercel` も削除する
- 4.5MB 上限を前提にしたコメントを直す（D14）。`MAX_PROCESSED_IMAGE_SIZE`（4MB）の値は変えず、理由を書き換える
- `overrides.sharp` は Workers では使われないが、`npm audit` の対象には残るので、外すかどうかを判断する
- 検証用サブドメイン、Cloudflare Access のアプリ、Supabase Auth の検証用 Redirect URL を削除する
- Vercel のプロジェクトを削除し、プランを解約する
- 下記のドキュメントを更新し、本書を `99-archive/` へ移す
- 次の作業（モノレポ化。[api-plan.md](./api-plan.md#3-モノレポ化)）へ進む

| ドキュメント | 更新内容 |
| --- | --- |
| [deployment.md](../04-operations/deployment.md) | 構成表、ビルド、ブランチ運用の図、リリース前チェックリスト（「Vercel 側にも設定した」）、本番の環境変数の置き場 |
| [monitoring.md](../04-operations/monitoring.md) | ログの確認先、Search Console の手順の「Vercel の環境変数」 |
| [overview.md](../03-architecture/overview.md) | 技術スタック、構成図、4.5MB の記述 |
| [storage.md](../03-architecture/storage.md) | 直接アップロードの理由 |
| [database.md](../04-operations/database.md) | `getPrisma()` の2つの経路（Node.js と Hyperdrive）。Prisma 7 と `prisma.config.ts` は 1-1 で、生成物の分け方（P9）は 1-6 で記載する |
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

## 6. リスクと対策

| リスク | 影響 | 対策 |
| --- | --- | --- |
| Worker の起動が上限（1秒）を超える | デプロイできない | Phase 0 で測った。Worker は非圧縮 14.9 MiB（上限 64 MiB）、起動の CPU 時間はローカルで約 280 ms。デプロイ時に Wrangler が出す `startup_time_ms` を見て、増えてきたらグローバルスコープでの初期化を減らす（Prisma の `compilerBuild = "small"` で Wasm を約半分にする手もある） |
| Prisma の生成物が Workers で動かない | Worker の上で最初のクエリから失敗する。ビルドは通るので気づきにくい | Phase 0 で Workers 用の生成物1つに決め（P9）、`preview` で主要ページが表示できることを確かめた。1-6 で Vercel でも同じ生成物を使い、本番で確かめてから移行する |
| Turbopack でのビルドで挙動が変わる | 本番の表示や動作が webpack のときと変わる | Next.js 15.5 では beta。1-5 で単独の PR にし、Vercel の本番で確かめてから 1-6 に進む |
| Prisma のクライアントをリクエスト間で共有してしまう | 本番で断続的にクエリが失敗する | Phase 1-2 で呼び出しを `getPrisma()` に一本化し、Phase 2-3 で Workers 用の経路を足す。Workers で context が取れないときはエラーにする |
| core の切り出し（Phase 1-2）で動作が変わる | 認可の漏れ、表示の崩れ | ドメインごとに PR を分け、既存のユニットテストと E2E を通す。認可は core の中で行い、core のテストで確かめる |
| Prisma 8 の正式版が出て、7 系の保守が終わる | 依存の脆弱性に対応できなくなる | 8 は ORM の操作方法から変わるので、正式版が出たら 7 系の保守期間と移行手順を確認して別に計画する（P7） |
| Hyperdrive のクエリキャッシュで古い値が返る | いいね数などが更新されない、ヘルスチェックが嘘をつく | キャッシュを無効にして作成する（Phase 2-2） |
| レスポンス後の処理が打ち切られる | エラー通知が届かない | `after()` に載せる（Phase 1-3）。V12 で確認する |
| キャッシュの設定漏れ | お知らせや sitemap が更新されない、投稿が一覧に出ない | V4・V6・V7 で確認する |
| Cloudflare の機能が HTML を書き換える | CSP 違反で GA などが止まる | Rocket Loader などを無効にする（Phase 4）。V9 で確認する |
| 静的アセットにセキュリティヘッダが付かない | `nosniff` などが抜ける | `public/_headers`（Phase 2-3）。V10 で確認する |
| 検証環境が本番 DB を使う | テストデータが本番に残る | Cloudflare Access で閉じ、検証用アカウントだけで操作して後で消す |
| デプロイ直後に古いタブの Server Action が失敗する | 投稿などが1回失敗する | Vercel でも Skew Protection を使っていなければ今と同じ。OpenNext の `skewProtection` は実験扱いなので、今回は入れない |
| Next.js 15 のセキュリティ修正が終わる（2027-01-31）、OpenNext が 15.5 系のサポートを外す | 脆弱性に対応できなくなる。Next.js の更新が先に必要になる | 15.5 系の最新に追従する（OpenNext 1.21.0 は 15.5.29 以上が必要）。Next.js 16（OpenNext の対象は 16.4.5 以上）に上げるのを、移行の前にするか後にするかを判断する |
| Cloudflare が Next.js の実行方式の軸足を vinext に移す | OpenNext の更新や、新しい Next.js への対応が遅れる | 新しいアプリには vinext が勧められている（2026-12 時点）。移行は PoC で動いた OpenNext で進め、vinext は移行が終わってから評価する |
| ログの保持期間が Vercel と違う | 障害の調査期間が変わる | Workers Logs の保持期間は7日（Phase 0 で確認）。切替のときに [monitoring.md](../04-operations/monitoring.md) に書く |

## 7. 工数の目安

| フェーズ | 工数 | 本番への影響 |
| --- | --- | --- |
| Phase 0 事前確認と PoC | 0.5〜1日 | なし |
| Phase 1 両対応の変更 | 4.5〜8日（うち 1-2 の core の切り出しが 3〜5日、1-5・1-6 が 0.5〜1日） | Vercel のまま通常のリリース |
| Phase 2 Cloudflare 側の構築 | 1日 | DNS 移管（向き先は Vercel のまま） |
| Phase 3 検証 | 1〜2日 | 本番 Supabase の Redirect URL に一時的に追加 |
| Phase 4 本番の切替 | 0.5日 + 監視 | **切替**。DNS の付け替えだけで戻せる |
| Phase 5 後片付け | 0.5日 | 切替の2〜4週間後 |

合計で作業 **8〜13日**、Vercel の削除までの期間を含めると **約1か月半**です。

# データベース運用

## 大原則

**スキーマの正は `supabase/migrations/*.sql`（Supabaseマイグレーション）です。**

`prisma/schema.prisma` は `prisma db pull` で生成される **Prisma Client 用のイントロスペクション成果物**であり、
**手で編集しません**（例外は先頭の `generator` / `datasource` ブロックだけ。[Prisma の構成](#prisma-の構成)）。
RLS・ストレージポリシー・トリガー・関数もすべてマイグレーションSQLに含めます。

### 禁止事項

```bash
prisma db push      # ✗ 使わない
prisma migrate      # ✗ 使わない
```

マイグレーションを迂回してスキーマを変更すると、リポジトリと実DBがドリフトします。
本番へは `supabase db push` でしか反映されないため、`prisma db push` で入れた変更は**本番に届きません**。

さらに、**式インデックス（例: `plants_name_normalized_key`）は Prisma のスキーマに現れません**
（`prisma db pull` は doc コメントを付けるだけ）。この状態で `prisma migrate` / `prisma db push` を使うと、
Prisma は認識していないインデックスを**黙って DROP します**。

## 変更手順

### 1. マイグレーションを作成する

**手書きの場合:**

```bash
supabase migration new <名前>
# 生成された supabase/migrations/<timestamp>_<名前>.sql に SQL を書く
```

**大きな変更の場合:** ローカルDBに変更を反映してから差分を生成します。

```bash
supabase db diff -f <名前>
```

> `--schema public` は `storage` / `auth` スキーマの差分を拾いません。
> ストレージポリシーなどは `--schema storage,auth,public` を指定するか、手動で追記してください。

### 2. ローカルで適用・確認

```bash
supabase db reset    # 全マイグレーション適用 + seeds/*.sql 投入
npm run test:db      # RLS・ポリシーの pgTAP テスト
```

### 3. Prisma を追従させる

```bash
npm run db:pull      # prisma db pull + prisma generate
```

### 4. コミット

マイグレーションSQL と `schema.prisma` を**セットでコミット**します。

## 新規テーブルを作るとき

1. 同じマイグレーション内で `ENABLE ROW LEVEL SECURITY` を設定する
   （意図的に無効のままにする場合は**理由をPRに明記**）
2. 必要な SELECT ポリシーのみ追加する（書き込みは Prisma 経由が原則）
3. `supabase/tests/01_rls_structure.sql` の**テーブル一覧・ポリシー断言・`plan()` 件数**を更新する
4. `npm run test:db` が通ることを確認する

詳細は [../03-architecture/security.md](../03-architecture/security.md) を参照してください。

## 一意インデックスを追加するとき

1. **既存データの重複を先に解消する。** 参照されている行を消すと関連データを失うため、
   削除ではなく代表行への**マージ**（子テーブルの外部キーを付け替え）にする。
   何をマージしたかは `RAISE NOTICE` で本番の適用ログに残す
   （実例: `20260809152920_add_plants_name_normalized_unique_index.sql`）
2. `supabase/tests/01_rls_structure.sql` の第7節に `has_index` / `index_is_unique` を追加し、
   `plan()` 件数を更新する（式インデックスは `col_is_unique` では検証できない）
3. 正規化を伴う場合は、**アプリ側の実装と式を1:1で対応**させる
   （`src/core/plant/plant-name.ts` / `src/core/plant/plant-name-query.ts` が実例。
   以前は `src/lib/` にあり、適用済みのマイグレーションのコメントには古い場所が残っている）。
   片方だけ変えると「アプリは重複と判定しないのに DB が一意違反を返す」状態になる
4. `npm run db:pull` しても**式インデックスは `schema.prisma` に現れない**（doc コメントのみ）。
   Prisma Client は制約を知らないので `upsert` / `connectOrCreate` は使えず、
   「事前チェック → `create` → P2002 を握って既存IDを返す」パターンが必要になる
5. **`supabase db reset` は空テーブルにインデックスを張るだけなのでマージ処理を通らない。**
   重複を仕込んでマイグレーションを単体実行し、関連データが保たれることを別途確認する

## Prisma の構成

Prisma 7 を使います（2026-12 に 6.4.1 から更新）。Prisma 7 は Rust のクエリエンジンを持たず、
DB への接続をドライバ（`@prisma/adapter-pg` = node-postgres）に任せます。

### バージョン

- `prisma` / `@prisma/client` / `@prisma/adapter-pg` の3つは、**`^` を付けずに同じ版に固定**する
- **`latest` で入れない。** 2026-12 時点で npm の `latest` は Prisma 8 の RC を指している。8 の CLI には
  `generate` と `db pull` がなく、使い方が大きく変わるため、8 系へ上げるかは別に判断する
- 更新の手順は [Prisma を更新するとき](#prisma-を更新するとき)

### `schema.prisma` の generator / datasource

モデル定義は `db pull` の生成物ですが、先頭の `generator`（2つ）と `datasource` のブロックは `db pull` が中身を保つので、
**ここだけは手で管理します**。

generator は2つあり、`output` と `runtime` だけが違います。

| generator | `runtime` | 出力先 | 使う場所 |
| --- | --- | --- | --- |
| `client` | 書かない（Node.js） | `src/generated/prisma` | Vercel、`next dev`、Vitest、E2E（シードと Playwright） |
| `workers` | `cloudflare` | `src/generated/prisma-workers` | Cloudflare Workers 向けのビルドだけ（[Workers 向けのビルド](#workers-向けのビルド)） |

| 設定 | 理由 |
| --- | --- |
| `provider = "prisma-client"` | Prisma 7 の generator（旧来の `prisma-client-js` は使わない） |
| `output` | この generator は出力先の指定が必須 |
| `moduleFormat = "cjs"` | 既定の ESM で出すと `import.meta` を含み、Playwright が `e2e/plant-page.test.ts`（`src/lib/prisma.ts` を読み込む）を読めない。`workers` も揃える |
| `runtime = "cloudflare"`（`workers` だけ） | Workers で動く生成物になる。Wasm を `.wasm?module` で読み込むので、tsx・Playwright・webpack では読み込めない（[移行計画の P9](../05-backlog/cloudflare-migration-plan.md#prisma-の生成物について2026-12-11-に確認)） |
| datasource に `url` を書かない | Prisma 7 では接続先を `prisma.config.ts` に書く |
| `schemas = ["auth", "public"]` | `auth.users` を参照するため。複数スキーマは Prisma 7 で正式機能になり、`previewFeatures` は不要 |

**`db pull` はこれらのブロックの中のコメントを消します。** 説明は `schema.prisma` に書かず、ここに書きます。
`db pull` は generator を2つとも残します（2026-12-22 に確かめた）。

### 生成されるクライアント

- `prisma generate` は、2つの generator の生成物（`src/generated/prisma` と `src/generated/prisma-workers`）を両方作る。
  どちらも**コミットしない**（`.gitignore` 済み）。`npm install` の `postinstall` と、Vercel の `vercel-build` で毎回作り直す
- **生成物は `#prisma/client`（型・`Prisma` 名前空間・`PrismaClient`）と `#prisma/enums`（enum だけ）から import する。**
  `package.json` の `imports` に書いた名前で、`src/generated/prisma` のファイルを指す。core の中も同じ。
  `@prisma/client`・`@/generated/...`・相対パスでは読まない（ESLint のエラーになる）
  - 理由: Workers 向けのビルドでは、この2つの名前だけを Workers 用の生成物に差し替える。パスで読むと差し替わらず、
    Node.js 用の生成物（Wasm を base64 にした約 4.6 MB の JS を読み込む）も Worker に入る
  - TypeScript・Vitest・tsx（E2E のシード）・Playwright・Next.js は `package.json` の `imports` をそのまま解決するので、別名の設定は要らない
- ESLint と Vitest のカバレッジの対象からは外している

### Workers 向けのビルド

環境変数 `NEKO_BUILD_TARGET=workers` を渡してビルドすると、`next.config.ts` が次の2つを足します。
渡さないビルド（Vercel・`next dev`・CI）は、この設定が無いときと同じです。

- `turbopack.resolveAlias` で、`#prisma/client` と `#prisma/enums` を `src/generated/prisma-workers` に向ける
- `outputFileTracingExcludes` で、node_modules の Wasm と `@vercel/og` をファイルの追跡から外す。Next.js 16.3 から、
  Wasm を読み込む生成物（Workers 用）を使うと追跡が node_modules 全体を取り込み、OpenNext がその中の Wasm と `@vercel/og` を Worker に入れるため
  （[移行計画の P9](../05-backlog/cloudflare-migration-plan.md#prisma-の生成物について2026-12-11-に確認)）。
  サーバー側で Wasm のパッケージや OG 画像を使い始めるときは見直す

この環境変数は、`open-next.config.ts` の `buildCommand`（`NEKO_BUILD_TARGET=workers npm run build`）で渡しています。
OpenNext のビルド（`npm run preview` と、Workers Builds の `npx @opennextjs/cloudflare build`）は、Next.js のビルドにこのコマンドを使うので、
スクリプトの側で渡す必要はありません。**`buildCommand` を消すと、Worker の上で最初のクエリが失敗します**（Node.js 用の生成物が入るため）。
Next.js のビルドだけを確かめるときは、手で渡します。

```bash
NEKO_BUILD_TARGET=workers npx next build
```

サーバーのバンドルが読む Prisma のランタイムが `@prisma/client-<ハッシュ>/runtime/wasm-compiler-edge` だけになり、
Node.js 用の `runtime/client` と `runtime/query_compiler_fast_bg.postgresql.wasm-base64.js` を読まなければ差し替わっています。
このビルドで出る `The file pattern ... matches ... files` の警告は、上の追跡の不具合によるもので、想定どおりです。
OpenNext でビルドしたあとは、`npx wrangler deploy --dry-run --outdir <出力先>` で Worker を束ねると、
大きさ（`Total Upload`）と、Worker が読む Prisma のランタイム（ソースマップに `wasm-compiler-edge` だけが出る）を確かめられます。

### CLI の設定（`prisma.config.ts`）

- Prisma CLI（`generate` / `db pull` / `validate`）の設定。接続先は `DIRECT_URL`、無ければ `DATABASE_URL`
- **Prisma 7 の CLI は `.env` を自動で読みません。** `npm run db:pull` は `dotenv -e .env.local --` を挟むのでそのまま動く。
  `npx prisma db pull` を直接実行すると接続先が無いため失敗する
- 接続先は `env()` ではなく `process.env` で読む。`env()` は未設定だと例外になり、DB の環境変数が無い CI の
  `npm ci`（postinstall の `prisma generate`）が落ちるため。`generate` は DB に接続しない

### アプリから DB への接続

`src/lib/prisma.ts` が `DATABASE_URL` で接続します。Prisma 6 は接続文字列を自前で解釈していましたが、
Prisma 7 は node-postgres に任せるため、解釈と既定値が変わります。
**`src/lib/pg-pool-options.ts` で Prisma 6 と同じ動きに揃えています。**

| 項目 | Prisma 6 | node-postgres の既定 | `pgPoolOptions` での扱い |
| --- | --- | --- | --- |
| TLS（`sslmode` の指定なし） | 試みる（証明書は検証しない） | **平文** | ローカル（`127.0.0.1` / `localhost` / `[::1]`）以外なら暗号化を必須にする（証明書は検証しない） |
| `sslmode=prefer` / `require` | 暗号化する（証明書は検証しない） | 証明書を検証する（`verify-full` 扱い） | `uselibpqcompat=true` を足し、証明書は検証しない |
| `connection_limit` | 接続数の上限 | 読まない（既定 10） | `max` に移す |
| `connect_timeout` | 既定 5 秒 | 読まない（無制限） | ミリ秒にして移す。無ければ 5 秒 |
| `pgbouncer=true` | 名前付きのプリペアドステートメントを使わない | 読まない | そのまま。adapter-pg はもともと使わないので、Supavisor のトランザクションモード（6543）でも動く |

- 本番の `DATABASE_URL` は今の値のままで動き、暗号化の強さも Prisma 6 のときと同じです
- 証明書まで検証するには `sslmode=verify-full` と Supabase の CA 証明書が要ります。今は入れていません
- Docker のサービス名（`compose.yml` で使う `supabase_network_neko-plant` 内のホスト名など）でローカルの DB に繋ぐときは、
  ローカルと判定できないので `DATABASE_URL` に `sslmode=disable` を付けてください

### Cloudflare Workers での接続

`getPrisma()` は、動いている場所で接続の作り方を変えます。DB への接続は、必ず `getPrisma()` を通します
（[core.md](../03-architecture/core.md)）。

| 動いている場所 | 接続先 | クライアント |
| --- | --- | --- |
| Node.js（Vercel・`next dev`・ビルド時の sitemap の事前生成・Vitest・tsx・Playwright） | `DATABASE_URL`（`pgPoolOptions` を通す） | プロセスで1つだけ作って使い回す |
| Cloudflare Workers（`navigator.userAgent` が `Cloudflare-Workers`） | Hyperdrive（バインディング `HYPERDRIVE`） | **リクエストごとに作る** |

- **Workers ではリクエストごとに作ります。** Workers は、あるリクエストで開いた接続を別のリクエストで使えません
  （使うとエラーになる）。キーは OpenNext の `getCloudflareContext()` が返す `ctx`（Workers の ExecutionContext）で、
  1つのリクエストの中では middleware・RSC・Server Action をまたいで同じオブジェクトです（移行計画の Phase 0 で確かめた）。
  Hyperdrive が DB への接続を保っているので、クライアントを作り直しても DB への接続は増えません
- **Workers でリクエストの外（モジュールの読み込み時など）から呼ぶと、エラーになります。** Node.js 用のシングルトンに逃がすと、
  接続をリクエストをまたいで使い回して壊れるため、`getCloudflareContext()` のエラーをそのまま投げます。
  DB を読む処理は、リクエストの中（ページ・Server Action・Route Handler の中）で `getPrisma()` を呼んでください
- Hyperdrive の接続文字列は、`pgPoolOptions` を通さずにそのまま渡します。`pgPoolOptions` は Supavisor に直接つなぐときの TLS を
  Prisma 6 に揃えるためのものです。DB との間の TLS は Hyperdrive が張ります
- node-postgres のプールの設定は、`max: 5`（1つのリクエストで同時に開く接続の上限。Worker が同時に開けるソケットは 6 本まで）と、
  `connectionTimeoutMillis: 5000`（Node.js の経路と同じ）。接続はリクエストの中では使い回します。OpenNext のドキュメントの例は、
  接続をリクエストをまたいで使い回さないために `maxUses: 1`（接続を1回で捨てる）を付けています。ここではプールそのものをリクエストごとに作るので付けません
- `omit`（auth.users の秘匿列の既定除外）とログの設定は、2つの経路で同じです

Hyperdrive の設定（Cloudflare のダッシュボードで作成。ID は `wrangler.jsonc`）:

| 項目 | 値 | 理由 |
| --- | --- | --- |
| 接続先 | Supabase の**直接接続**（`db.<プロジェクト>.supabase.co:5432`、ユーザー `postgres`） | Hyperdrive 自身が接続をまとめるので、Supavisor（6543）を挟まない。直接接続のホストは IPv6 だけだが、Hyperdrive は繋がる（作成時の接続確認が通った） |
| クエリのキャッシュ | 無効 | 投稿・いいねの直後に古い結果を返さないため |
| 最大接続数 | 10 | Supabase の Free（Nano）の直接接続の上限は 60。Vercel の経路（Supavisor）と移行期間中は併用する |

Hyperdrive は DB への接続を DB の近くで保ちますが、**問い合わせのたびの往復は、Worker の動いている場所と DB の距離で決まります**。
このため Worker は、DB に一番近い拠点で動かしています（[deployment.md の「Worker を動かす場所」](./deployment.md#worker-を動かす場所)）。

手元では、`wrangler.jsonc` の `localConnectionString` でローカルの Supabase（`127.0.0.1:54322`）に繋ぎます（`npm run preview`）。

**DB のパスワードを変えるときは、Hyperdrive の設定も更新します。** Hyperdrive は作成時の接続文字列（パスワードを含む）を持っているので、
Vercel の `DATABASE_URL` / `DIRECT_URL` と GitHub の `SUPABASE_DB_PASSWORD` だけを変えると、Workers から繋がらなくなります。

### Prisma を更新するとき

1. 3つのパッケージを同じ版にして入れる（`npm install --save-exact`。`prisma` は `-D`）
2. `npm audit --omit=dev --audit-level=high` を確認する。`@prisma/client` は `prisma`（CLI）を任意の peer 依存に持つため、
   **CLI の依存も本番の依存として監査されます**。`package.json` の `overrides` の `effect` と `mysql2` はこのために置いている
   （[deployment.md](./deployment.md#security-ジョブが落ちたとき)）
3. `npm run db:pull` でモデル定義に差分が出ないか確認する
4. `npx playwright test --list` で E2E のテストファイルが全部読み込めるか確認する（生成物の形式が変わると `e2e/plant-page.test.ts` で落ちる）
5. ユニットテスト・E2E と、Vercel のプレビューでの投稿・いいね・削除を通す

## 本番反映

**リモートの Supabase プロジェクトは本番のみ**です。

### 自動（通常はこちら）

**main にマージされると GitHub Actions が `supabase db push` を自動実行します。**

- ワークフロー: `.github/workflows/supabase-deploy.yml`
- 条件: `supabase/migrations/**` に変更がある push のみ
- `supabase migration list --linked` で適用状況を、`--dry-run` で当たるSQLをログに残してから適用
- `concurrency: supabase-production` により同一DBへの同時実行を防止
- GitHub の `production` Environment に保護ルールを設定すれば**手動承認**を挟めます

### 手動（例外時）

```bash
supabase db push --dry-run   # 必ず先に確認
supabase db push
```

### 事前検知

CI の Playwright ジョブが `supabase start` で**まっさらなDBに全マイグレーションを適用**します。
壊れたマイグレーションは本番前にCIで落ちます。

## マイグレーション状態の修復

リポジトリとリモートの適用状況がずれた場合:

```bash
supabase migration list --linked                            # 現状を確認
supabase migration repair --status applied <タイムスタンプ>   # 適用済みとして記録
supabase migration repair --status reverted <タイムスタンプ>  # 未適用に戻す
```

## 落とし穴

| 事象 | 対処 |
| --- | --- |
| `config.toml` の `[storage.buckets.*]` がリモートに反映されない | **ローカルCLI専用の設定**。バケットの実体はマイグレーション内で `insert into storage.buckets ...` する（`20260711165057` の教訓） |
| `db diff` がストレージポリシーを拾わない | `--schema storage,auth,public` を指定するか手動追記 |
| 古いマイグレーションが今は存在しないテーブルを参照している | 正常。歴代の積み上げなので、**現在の状態は最新のマイグレーション群と pgTAP テストで確認**する |
| マスタデータを `seeds/` に置いたのに本番に入っていない | `seeds/*.sql` は**ローカルの `db reset` 専用**でリモートに届かない（`supabase db push` はマイグレーションのみ）。参照整合が必要なマスタはマイグレーションへ移す |
| 式インデックスが `schema.prisma` に出てこない | 正常。Prisma は式インデックスを表現できず doc コメントだけが付く。`prisma migrate` を使うと消えるので使わない |
| `npx prisma db pull` が接続先が無いと言って失敗する | Prisma 7 の CLI は `.env` を読まない。`npm run db:pull` を使う |
| `#prisma/client` が見つからない | 生成物はコミットしていない。`npm install`（postinstall）か `npx prisma generate` で作る |
| ESLint が `generated/prisma` の import をエラーにする | 生成物は `#prisma/client`（enum だけなら `#prisma/enums`）から import する。理由は [生成されるクライアント](#生成されるクライアント) |
| `db pull` の後、`schema.prisma` の generator / datasource に書いたコメントが消える | 仕様。説明は [Prisma の構成](#prisma-の構成) に書く |

## マスタデータの置き場

**性質で置き場を分けます。** どちらも「マスタ」でも扱いは正反対です。

| | 運用マスタ（例: `neko`） | UGCマスタ（例: `plants`） |
| --- | --- | --- |
| 性質 | 閉じた一覧。書き込みAPIがなく、増えない | ユーザーが `addPlant` で増やす。増え続ける |
| 置き場 | **マイグレーション** | **`seeds/`（開発・E2E用サンプルのみ）** |
| 理由 | `pets.neko_id` が参照する。誤字が本番に出れば全ユーザーのプロフィールに出る。環境間で内容が一致すべき | 本番のID空間はユーザー起点。マイグレーションで固定行を入れると本番とdevでIDがずれ、本番にサンプルを押し込むことになる |
| 追加・修正 | 新しいマイグレーションで `INSERT ... ON CONFLICT DO NOTHING`（冪等に）。表記の修正は `UPDATE` を `INSERT` より**先**に置く（逆順だと新旧2件が並ぶ） | 管理画面 or Server Action（`plants` は `updatePlant` / `deletePlant` が管理者限定） |

## シードデータ

| ファイル | 内容 | 実行タイミング |
| --- | --- | --- |
| `supabase/seeds/plants.sql` | 植物マスタ（開発・E2E用サンプル。UGCマスタなのでマイグレーションに入れない） | `supabase db reset` で自動 |
| `scripts/e2e-seed.ts` | ユーザー・植物・猫・投稿 | `npm run seed:e2e` |

猫種マスタ（`neko`）は**マイグレーションで投入**されます（`20260809153832_neko_breeds_master_to_migration.sql`、49種）。
`scripts/e2e-seed.ts` は `neko` を削除しないので、シードを何度実行しても猫種のIDはずれません。

## 関連ドキュメント

- [../03-architecture/data-model.md](../03-architecture/data-model.md) — テーブル構成
- [../03-architecture/security.md](../03-architecture/security.md) — RLS・ポリシー
- [deployment.md](./deployment.md) — CI/CD 全体

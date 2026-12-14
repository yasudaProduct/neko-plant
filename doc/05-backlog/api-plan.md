# API と packages/core の計画

> **ステータス: 計画（2026-12）**。claude.ai での相談で決めた方針と、そこから導いた設計の案です。
> 全体の順番は [mobile-app-plan.md](./mobile-app-plan.md#2-全体の順番)、web の Cloudflare 移行は
> [cloudflare-migration-plan.md](./cloudflare-migration-plan.md) にあります。
>
> §2 の core の設計ルールは、移行計画の Phase 1-2 で `src/core/` を作るときから適用します。
> その最初の PR（1-2a）でルールを `03-architecture/` へ移し、本書からはリンクだけにします。

## 1. 構成

決まっていること:

| 項目 | 方針 |
| --- | --- |
| API の置き場 | **web とは別の Worker**（`apps/api`）。web の Route Handler には置かない |
| 業務ロジック | **`packages/core`** に置き、web（Server Actions）と API で共有する。どちらも core を呼ぶだけの薄い層にする |
| フレームワーク | **未定**。web の Cloudflare 移行が終わってから決める。Workers で動くことが前提条件（[§7](#7-フレームワークの選定)） |
| DB / Auth / Storage | Supabase のまま。DB には Hyperdrive 経由で接続する |
| 認証 | Supabase Auth のアクセストークン（JWT）を、API が **JWKS で検証**する。そのために JWT 署名鍵へ移行する（[§5](#5-認証)） |
| 画像 | 今の「Storage へ直接アップロード → パスだけ渡して再検証」をアプリでも使う（[§4](#4-画像)） |

```
                          Cloudflare
              ┌───────────────────────────────────────────────┐
  ブラウザ ──▶│ Worker: web（OpenNext）                        │
              │   Server Actions / RSC ───┐                    │
              │                           ├─▶ packages/core ───┼─▶ Hyperdrive ─▶ Supabase PostgreSQL
  アプリ ────▶│ Worker: api                │   （認可もここ）    │                 （Prisma。RLS はバイパス）
              │   JWT の検証・ルーティング ─┘                    │
              └───────────────────────────────────────────────┘

  ブラウザ・アプリ ──▶ Supabase Auth / Storage（anon key。RLS とストレージポリシーが効く。今と同じ）
```

DB への2つの経路（[overview.md](../03-architecture/overview.md#最重要-dbへの2つの経路)）は、アプリが増えても変わりません。
アプリにも anon key を埋め込むので、**RLS とストレージポリシーが独立した防壁である**という前提もそのままです。

## 2. core の設計ルール

API のフレームワークを後から選べるように、core を Next.js にも特定のフレームワークにも依存させません。

| ルール | 理由 | 守らせ方 |
| --- | --- | --- |
| **`next/*` を import しない** | API の Worker は Next.js を使わない | ESLint の `no-restricted-imports` で禁止する（`src/core/**`、後に `packages/core`） |
| 受け取るのは **db（`PrismaClient`）、認証済みユーザー、入力値だけ**。Request / Response、Cookie、フレームワーク固有のコンテキストには触れない | フレームワークの入出力に縛られない。Workers ではリクエストごとに db を作るので、db を引数で受け取れば core は接続の作り方を知らなくてよい | 関数の形を `(db, actor, input)` に揃える。core の外（`@/lib/supabase/*` など）の import も ESLint で禁止する。例外は zod と Prisma の生成物（型） |
| エラーは HTTP ステータスではなく**ドメインのエラー**として返す | ステータスへの変換は API の仕事。Server Actions は `ActionResult` に変換する | 結果の型で返す。想定外の例外（DB の障害など）だけを throw する |
| 入力の **zod スキーマは core に置く** | web とアプリ（API 経由）で同じ検証をする | core の関数の入口で `safeParse` する |
| **認可（所有者チェックなど）は core で行う** | Prisma は RLS をバイパスする。呼び出し側が増えても確認漏れが起きないようにする | 認証済みユーザーを引数に取る関数の中で、所有者とロールを確かめる |

このルールから、次のことも決まります。

- **環境変数を読まない。** 必要な設定値（AI 判定のレート制限など）は引数で渡す。Workers と Node.js で環境変数の渡り方が違うため
- **外部サービスを呼ばない。** Storage の削除、AI 判定の API、Notion、Webhook は呼び出し側で行う。core は「消すべき画像のパス」などを戻り値で返す
- **`revalidatePath` とエラー通知（`reportError`）は呼び出し側で行う。** どちらも Next.js（`after()`）や Workers（`waitUntil`）に依存するため
- **ロールは JWT のクレームではなく DB（`public.users.role`）から読む。** 今の `getUserData()` と同じ。ロールの変更をすぐに効かせるため

### core に置くもの・置かないもの

| 置くもの | 置かないもの |
| --- | --- |
| DB の読み書き、認可、集計（共存実績など） | UI、`revalidatePath`、Cookie・セッションの扱い |
| 入力の zod スキーマ、ドメインの定数（枚数・文字数の上限など） | 外部サービスの呼び出し（Storage・AI・Notion・Webhook） |
| 純粋な関数: 共存実績のランクと文言（`coexistence.ts`）、画像パスの検証（`storage-path.ts`）、植物名の正規化（`plant-name.ts`） | 環境変数の読み取り |

共存実績の文言を core に置くのは、**「危険と断定しない」表現を web とアプリで同じにする**ためです
（[service-description.md](../01-product/service-description.md) §5）。

AI 判定（今の `identifyPlantFromImage`）は、レート制限（DB）と判定結果の植物との突き合わせ（DB）を core に置き、
AI の API の呼び出しは呼び出し側に置きます。

### 関数の形（案）

```ts
// src/core/post/create-post.ts
export const createPostInput = z.object({
    images: z.array(z.object({ path: z.string(), plantIds: z.array(z.number().int()) })).min(1).max(MAX_POST_IMAGES),
    petIds: z.array(z.number().int()).min(1).max(MAX_POST_PETS),
    comment: z.string().max(MAX_POST_COMMENT_LENGTH).optional(),
});
export type CreatePostInput = z.input<typeof createPostInput>;

export async function createPost(
    db: Db,               // PrismaClient
    actor: Actor,         // { authId: string }。Supabase の user id（JWT の sub）
    input: CreatePostInput,
): Promise<CoreResult<{ postId: number; revalidate: { plantIds: number[]; aliasId: string } }>> {
    // 型は付けるが、実行時にも必ず検証する（Server Action にも API にも、信用できない値が届く）
    const parsed = createPostInput.safeParse(input);
    if (!parsed.success) return fail("VALIDATION_ERROR", "入力内容を確認してください。");

    const me = await db.public_users.findUnique({ where: { auth_id: actor.authId } });
    if (!me) return fail("AUTH_REQUIRED", "ユーザーが見つかりません。");
    // 画像パスの再検証、自分の猫か、植物が実在するか、トランザクションでの作成……（今の createPost と同じ）
}
```

```ts
// src/actions/post-action.ts（web 側。薄い層）
"use server";

export async function createPost(input: CreatePostInput): Promise<ActionResult<{ postId: number }>> {
    const actor = await getActor(); // supabase.auth.getUser() → { authId } | null
    if (!actor) return { success: false, code: ActionErrorCode.AUTH_REQUIRED, message: "ログインが必要です。" };

    try {
        const result = await core.createPost(getPrisma(), actor, input);
        if (!result.ok) return toActionResult(result.error);

        revalidatePath("/");
        // 植物ページとプロフィールも result.value.revalidate を使って再検証する
        return { success: true, message: "投稿しました。", data: { postId: result.value.postId } };
    } catch (error) {
        reportError(error, { scope: "createPost" });
        return { success: false, code: ActionErrorCode.INTERNAL_SERVER_ERROR, message: "投稿に失敗しました。" };
    }
}
```

### エラーの対応表

今の `ActionErrorCode`（`src/types/common.ts`）はすでに HTTP に依存しないドメインのコードなので、core に移してそのまま使います。
ユーザー向けのメッセージ（日本語）も core が返し、web とアプリで同じ文言を出します。

| core のエラー | 意味 | Server Action | API |
| --- | --- | --- | --- |
| `AUTH_REQUIRED` | 未ログイン、またはユーザーが存在しない | `AUTH_REQUIRED` | 401 |
| `FORBIDDEN` | 権限がない（管理者専用の操作など） | `FORBIDDEN` | 403 |
| `NOT_FOUND` | 対象がない。**他人のものを操作しようとした場合も `NOT_FOUND` にする**（存在を明かさない。今の `deletePost` と同じ） | `NOT_FOUND` | 404 |
| `VALIDATION_ERROR` | 入力が不正 | `VALIDATION_ERROR` | 400 |
| `ALREADY_EXISTS` | 重複（植物名の正規化キーなど） | `ALREADY_EXISTS` | 409 |
| `RATE_LIMITED` | 回数の上限に達した | `RATE_LIMITED` | 429 |
| （想定外の例外） | DB の障害など。core は throw する | `INTERNAL_SERVER_ERROR` | 500 |

### テスト

core は db を引数で受け取るので、ユニットテストではモックの db をそのまま渡します（`vi.mock` でモジュールを差し替えない）。
Server Actions のテストは「ログインの確認と、core の結果の変換」だけになります。
Workers のランタイムでのテスト（`@cloudflare/vitest-pool-workers` など）は API を作るときに検討します。

## 3. モノレポ化

**web の Cloudflare 移行（移行計画の Phase 2〜5）の後**に行います。npm workspaces を使い、まず `apps/web` と `packages/core` だけを作ります。
`apps/api` はフレームワークが決まってから、`apps/mobile` は API の後に足します。

```
neko-plant/
├── apps/
│   └── web/          今のリポジトリ直下の Next.js（src/ から src/core/ を除いたもの、next.config.ts、wrangler.jsonc、e2e/ など）
├── packages/
│   └── core/         src/core/ を移す（パッケージ名は @neko-plant/core の案）
├── supabase/         マイグレーションと pgTAP。全アプリ共通なのでルートに残す
├── doc/
└── package.json      "workspaces": ["apps/*", "packages/*"]
```

- Phase 1-2 で core の import を core の中だけに閉じておけば（ESLint のルールで保証する）、移動は機械的になる
- web は core を **TypeScript のソースのまま**使う（`next.config.ts` の `transpilePackages`）。core 用のビルド工程は持たない
- `prisma/schema.prisma` と Prisma の生成物の置き場（`packages/core` か、別の `packages/db` か）はこのときに決める。core が db の型に依存するので、core 側が第一候補。
  生成物は、移行計画の Phase 0 で決めた分け方に合わせる（[P9](./cloudflare-migration-plan.md#prisma-の生成物について2026-12-11-に確認)。
  生成物は動く環境に合わせる。web は Workers 用のビルドのときだけ Workers 用の生成物に差し替え、開発とテストは Node.js 用を使う。
  API の Worker は Workers 用の生成物だけを使う）
- CI（`pull_request.yml` / `playwright.yml`）のパス、Workers Builds のルートディレクトリ、`package-lock.json` の位置が変わる。
  `supabase-deploy.yml` は `supabase/` がルートに残るので変わらない
- アプリ（Expo）から core のスキーマや定数を使う場合に備えて、**Prisma を読み込まない入口**（例: `@neko-plant/core/schemas`）を分ける。
  アプリのバンドルに Prisma が入らないようにするため

## 4. 画像

**アップロードは今の設計をアプリでもそのまま使います**（[storage.md](../03-architecture/storage.md)）。

```
[アプリ]                                  [Supabase Storage]              [API]            [core]
  写真を選ぶ → 長辺 2048px・JPEG 0.85 に縮小
  supabase-js でアップロード ───────────▶ {auth_id}/{uuid}/...
                                          （ストレージポリシーがパスを強制）
  パス文字列だけを送る ─────────────────────────────────────────────▶ POST /v1/posts ─▶ isValidOwnedImagePath() で再検証
```

- 縮小の値（長辺 2048px・JPEG 品質 0.85）と上限（`MAX_POST_IMAGES` など）は core の定数を使い、web と揃える
- パスの再検証（`isValidOwnedImagePath()`）は core で行う。web からも API からも同じ関数を通る
- AI 判定は、今は処理済みの画像データを Server Action に送っている。アプリでは「アップロード済みのパスを送り、サーバー側で取り出して判定する」形にすると、
  同じ画像を2回送らずに済む。どちらにするかは API v1 で決める（[§8](#8-決めること)）

### アプリ用の縮小画像

一覧に元画像（長辺 2048px）をそのまま出すと、通信量と表示の速さで不利です。

- Supabase の画像変換は **Pro プラン以上**が必要
- **Cloudflare の画像変換**（Supabase Storage の公開 URL を元画像にして、幅と形式を指定して返す）は使える。
  移行計画の Phase 0（P8）で、公式ドキュメントで確かめた結果（2026-12-12）は次のとおり
  - **料金**: ユニークな変換が月 5,000 件まで無料で、超えると 1,000 件ごとに $0.50。元画像と変換パラメータの組み合わせを月に1回と数え、
    `format` と `quality` の違いは数えない。Cloudflare の外にある画像も同じ数え方
  - **変換元の制限**: 既定では同じゾーンの画像しか変換しないので、Supabase Storage を許可リスト（ゾーンの設定か、Worker の
    `images.url_transformations.allowed_origins`）に足す。**許可リストが効くのは `/cdn-cgi/image/` の URL だけ**で、Images バインディングと
    `cf.image` には効かない。API の Worker でそれらを使うなら、元画像のホスト名とパスをコードで確かめる。
    また、許可した元画像がリダイレクトすると、その先が許可していない場所でも変換される
  - **キャッシュ**: URL での変換結果は元画像のキャッシュ設定に従い、最短でも1時間キャッシュされる。**Images バインディングの応答は自動ではキャッシュされない**
  - **無料枠を超えたとき**: 無料のまま 5,000 件を超えると、新しい変換はエラー（9422）になる。元画像が別のゾーン（Supabase）にあるので、
    `onerror=redirect` で元画像に逃がすこともできない
- web の `next/image` も Phase 2 で Cloudflare Images（`IMAGES` バインディング）に移るので、課金の枠は web と合わせて見積もる（移行計画の P2）
- どの形で配るか（`/cdn-cgi/image/` の URL か、API の Worker でのバインディングか）は API v1 で決める（[§8](#8-決めること) の A8）

## 5. 認証

### API でのトークンの検証

アプリは Supabase Auth でログインし、アクセストークン（JWT）を `Authorization: Bearer` で API に送ります。
API はトークンを **JWKS（Supabase が公開する公開鍵）で検証**し、リクエストのたびに Supabase Auth へ問い合わせることはしません。

| 確かめること | 内容 |
| --- | --- |
| 署名 | JWKS の公開鍵で検証する。鍵はキャッシュし、`kid` が見つからないときだけ取り直す |
| `iss` | 自分の Supabase プロジェクトの Auth の URL であること |
| `aud` / `role` | `authenticated` のトークンだけを受け付ける。`anon` や `service_role` は通さない |
| `exp` | 期限切れを拒否する |
| `sub` | Supabase の user id。core に渡す認証済みユーザー（`{ authId }`）になる |

- web は今の `getUser()`（Supabase Auth に問い合わせて検証する）のままでよい。core に渡すものは同じ `{ authId }` になる
- JWT は失効まで有効なので、ログアウトや利用停止はトークンにすぐには反映されない。
  **利用停止は DB で判定し、core が書き込みのたびに確かめる**（[mobile-app-plan.md §3](./mobile-app-plan.md#3-ストア審査に必要な機能)）
- 検証に使うライブラリ（`jose` など）や supabase-js の機能を使うかは、フレームワークと一緒に決める

### JWT 署名鍵への移行

ストア審査の機能と一緒に、**web に先に入れます**（全体の順番の 4）。
今は JWT を共通鍵（JWT secret）で署名しているので、公開鍵（JWKS）での検証ができません。Supabase の JWT 署名鍵（非対称鍵）へ移行します。

- **本番の Supabase の設定変更**なので、実施前に確認を取る（CLAUDE.md の「本番環境」）
- 今の anon key / service role key は JWT secret で署名された JWT なので、古い JWT secret を無効にする前に、
  新しい形式の API キーへの切り替えが必要かどうかを確かめる。必要なら web・CI・`.env.example`・[setup.md](../02-development/setup.md) の鍵も更新する
- ローカル（`supabase start`）でも非対称鍵を使えるようにして、API のテストで JWKS の検証を通せるようにする

> **未確認**: 移行の手順、JWKS の URL、古い鍵との関係は、この作業環境から Supabase の公式ドキュメントに接続できなかったため確認していません。
> 着手時に公式ドキュメントで確かめてから手順を確定します。

Sign in with Apple は web とアプリの両方に追加します（[mobile-app-plan.md §3](./mobile-app-plan.md#3-ストア審査に必要な機能)）。
アプリでも、ログインした後は Google と同じく Supabase の JWT で API を呼びます。

## 6. API v1

アプリ MVP（[mobile-app-plan.md §4](./mobile-app-plan.md#4-expo-アプリ-mvp)）の画面に必要なものだけを出します。
管理画面（`/admin`）とお知らせ（`/news`）は web のみとし、API には出しません。

### 方針（案）

| 項目 | 方針 |
| --- | --- |
| バージョン | パスに `/v1` を付ける。**古い版のアプリが使われ続ける**ので、公開した後に互換性を壊す変更はしない（必要なら `/v2` を足す） |
| ドメイン | `api.neko-and-plant.com` |
| CORS | ブラウザからは呼ばせない（アプリ専用）。web は Server Actions を使い続ける |
| レート制限 | 書き込み（投稿・通報・いいね）に掛ける。今の投稿にはレート制限がない（[growth-backlog.md](./growth-backlog.md) の G11） |
| エラー | §2 の対応表で HTTP ステータスに変換する。本文は `{ code, message }` |
| ログと通知 | Workers Logs。エラー通知（`ERROR_WEBHOOK_URL`）は `ctx.waitUntil()` に渡して送る |

### エンドポイントの叩き台

今の Server Actions との対応で並べています。名前と形はフレームワークを決めるときに見直します。

| エンドポイント | 今の Server Action | ログイン |
| --- | --- | --- |
| `GET /v1/posts`（フィード）、`GET /v1/posts/search` | `getFeedPosts`、`searchPosts` | 任意（`likedByMe` の判定に使う） |
| `GET /v1/posts/{id}` | `getPost` | 任意 |
| `POST /v1/posts` | `createPost` | 必須 |
| `DELETE /v1/posts/{id}` | `deletePost` | 必須（本人） |
| `PUT` / `DELETE /v1/posts/{id}/like` | `togglePostLike`（再送しても結果が変わらない形に分ける案） | 必須 |
| `GET /v1/plants`、`GET /v1/plants/{id}`、`GET /v1/plants/{id}/posts` | `searchPlants`、`getPlant`、`getPlantCoexistence`、`getPostsByPlant` | 任意 |
| `POST /v1/plants` | `addPlant` | 必須 |
| `POST /v1/plant-identifications` | `identifyPlantFromImage` | 必須 |
| `GET /v1/users/{aliasId}`（投稿・猫・植物コレクション・集計を含む） | `getUserProfile`、`getPostsByUser`、`getPublicUserPets`、`getUserPlantCollection`、`getUserStats` | 任意 |
| `GET` / `PATCH /v1/me`、`PUT /v1/me/image`、`DELETE /v1/me`（退会） | `getUserProfileByAuthId`、`updateUser`、`updateUserImage`、`deleteUser` | 必須 |
| `GET` / `POST /v1/me/pets`、`PATCH` / `DELETE /v1/me/pets/{id}` | `getUserPets`、`addPet`、`updatePet`、`deletePet` | 必須 |
| `GET /v1/neko`（猫種） | `getNekoSpecies` | 不要 |
| 通報・ブロック・規約への同意 | 全体の順番の 4 で作る | 必須 |

## 7. フレームワークの選定

**web の Cloudflare 移行が終わってから決めます。** そのころには Workers での Prisma と Hyperdrive の動き方が分かっていて、判断材料が揃うためです。

| 観点 | 内容 |
| --- | --- |
| 前提 | **Workers で動く** |
| core との相性 | ハンドラから core を呼んで結果を HTTP に変換するだけで書ける。core の zod スキーマで入力を検証できる |
| アプリとの型の共有 | リクエストとレスポンスの型をアプリと共有できる（型を直接 export する、OpenAPI を生成する、など） |
| テスト | Workers のランタイムでテストできる |
| 保守 | 依存が少なく、更新が続いている |

候補は Hono など。フレームワークを使わず、素の `fetch` ハンドラで書く選択肢もあります。

## 8. 決めること

| # | 項目 | 決める時期 |
| --- | --- | --- |
| A1 | API のフレームワーク | web の移行後（§7） |
| A2 | 外部サービスを呼ぶ処理（Storage の削除、AI 判定、退会時の Auth ユーザー削除）を web と API でどう共有するか。両方に書くか、core の外に共有のパッケージを作るか | API v1 の着手時。Phase 1-2 の間は web 側に置く |
| A3 | AI 判定の入力（画像データを送る / アップロード済みのパスを送る） | API v1 |
| A4 | アプリとの型の共有方法 | A1 と一緒 |
| A5 | Prisma の schema と生成物の置き場（`packages/core` / `packages/db`） | モノレポ化のとき |
| A6 | レート制限の方式（Workers の機能を使うか、DB で数えるか）と対象 | API v1 |
| A7 | JWT の検証に使うライブラリ | A1 と一緒 |
| A8 | アプリ用の縮小画像の配り方（`/cdn-cgi/image/` の URL か、API の Worker での Images バインディングか）と、変換元の制限・キャッシュの方法（[§4](#4-画像)） | API v1 |

# core（業務ロジック）

`src/core/` には、web の Server Actions と、あとで作るアプリ用の API（別の Worker）の両方から使う業務ロジックを置きます。
モノレポにするとき（[api-plan.md §3](../05-backlog/api-plan.md#3-モノレポ化)）に `packages/core` へ移します。
API のフレームワークを後から選べるように、core は Next.js にも特定のフレームワークにも依存させません。

> **移行中です。** Server Actions の中身を、ドメインごとに core へ移しています（[移行計画の 1-2](../05-backlog/cloudflare-migration-plan.md#1-2-srccore-を作りserver-actions-の中身を移すd1)）。
> 今 core にあるのは、猫種の一覧、投稿の読み取り（一覧・詳細・サイト全体の集計）、共存実績の集計です。
> まだ移していない Server Actions は、今までどおり Prisma を直接使っています。

## 全体の形

```
  Server Action（src/actions/*.ts）             API の Worker（あとで作る）
    getActor() でログインを確かめる                JWT を検証する
    getPrisma() で db を取る                       リクエストごとに db を作る
          │                                             │
          └───────────▶ core（src/core/）◀──────────────┘
                         入力の検証・認可・DB の読み書き
                         CoreResult か値を返す。想定外の失敗は throw する
          ┌───────────────────┘                         │
          ▼                                             ▼
    revalidatePath、エラーの通知、                   HTTP のステータスに変える
    ActionResult への変換
```

**Prisma は RLS をバイパスします**（[overview.md](./overview.md#最重要-dbへの2つの経路)）。
DB が守ってくれないので、認可（ログインの有無、所有者、ロール）は core の中で確かめます。呼び出し側が増えても確認が漏れないようにするためです。

## ルール

| ルール | 理由 | 守らせ方 |
| --- | --- | --- |
| **`next/*` を import しない** | API の Worker は Next.js を使わない | ESLint で禁止する（[lint で守らせていること](#lint-で守らせていること)） |
| 受け取るのは **db、ログインしたユーザー（`Actor`）、入力値だけ**。Request / Response、Cookie、フレームワーク固有のコンテキストには触れない | フレームワークの入出力に縛られない。Workers ではリクエストごとに db を作るので、db を引数で受け取れば core は接続の作り方を知らなくてよい | 関数の形を `(db, actor, input)` に揃える。core の外（`src/lib` など）の import も ESLint で禁止する。例外は zod と Prisma の生成物 |
| エラーは HTTP のステータスではなく**業務上のエラー**として返す | ステータスへの変換は API の仕事。Server Actions は `ActionResult` に変える | `CoreResult` で返す。想定外の失敗（DB の障害など）だけを throw する |
| 入力の **zod スキーマは core に置く** | web とアプリ（API 経由）で同じ検証をする | core の関数の入口で `safeParse` する |
| **認可（所有者のチェックなど）は core で行う** | Prisma は RLS をバイパスする。呼び出し側が増えても確認が漏れないようにする | `Actor` を受け取る関数の中で、所有者とロールを確かめる |

このルールから、次のことも決まります。

- **環境変数を読まない。** 必要な設定値（AI 判定のレート制限など）は引数で渡す。Workers と Node.js で環境変数の渡り方が違うため
- **外部サービスを呼ばない。** Storage の削除、AI 判定の API、Notion、Webhook は呼び出し側で行う。core は「消すべき画像のパス」などを戻り値で返す
- **`revalidatePath` とエラーの通知（`reportError`）は呼び出し側で行う。** どちらも Next.js（`after()`）や Workers（`waitUntil`）に依存するため
- **ロールは JWT のクレームではなく DB（`public.users.role`）から読む。** 今の `getUserData()` と同じ。ロールの変更をすぐに効かせるため
- **画像は Storage の中のパスで返す。** 公開 URL にするのは呼び出し側。公開 URL の元になる Supabase の URL は環境変数にあり、
  アプリ向けの縮小画像の URL の形も API v1 で決めるため（[api-plan.md §4](../05-backlog/api-plan.md#4-画像)）。
  web は Server Action で公開 URL にする（例: `post-action.ts` の `toPost()`）

### core に置くもの・置かないもの

| 置くもの | 置かないもの |
| --- | --- |
| DB の読み書き、認可、集計（共存実績など） | UI、`revalidatePath`、Cookie・セッションの扱い |
| 入力の zod スキーマ、ドメインの定数（枚数・文字数の上限など） | 外部サービスの呼び出し（Storage・AI・Notion・Webhook） |
| 純粋な関数: 共存実績のランクと文言（`coexistence/rank.ts`）、ページングと検索語の丸め（`pagination.ts`）、ID の検証（`id.ts`）。あとで移すもの: 画像パスの検証（`storage-path.ts`）、植物名の正規化（`plant-name.ts`） | 環境変数の読み取り、画像の公開 URL の組み立て |

共存実績の文言を core に置くのは、**「危険と断定しない」表現を web とアプリで同じにする**ためです
（[service-description.md](../01-product/service-description.md) §5）。

AI 判定（今の `identifyPlantFromImage`）は、レート制限（DB）と、判定結果と既存の植物との突き合わせ（DB）を core に置き、
AI の API の呼び出しは呼び出し側に置きます。

## 型

### db（`src/core/db.ts`）

core の関数は db を作らず、引数で受け取ります。型は `Db` です。

- `Db` は `PrismaClient<never, typeof dbOmit>`。`dbOmit` は、`auth.users` のパスワードのハッシュと各種トークンを全クエリで結果から外す設定
- **db を作る側（web の `src/lib/prisma.ts`、あとで作る API の Worker）は、必ず `dbOmit` を `omit` に渡す。** 渡していない素の `PrismaClient` は `Db` の型に合わず、型エラーになる
- 外した列は、結果の型からも消える（誤って返そうとすると型エラーになる）

### ログインしたユーザー（`src/core/actor.ts`）

`Actor` は `{ authId: string }` です。`authId` は Supabase Auth のユーザー ID（JWT の `sub`）で、`public.users.auth_id` と同じ値です。

- 呼び出し側が署名を検証してから作る。web では `getActor()` が `supabase.auth.getUser()` から作る（`getSession()` は署名を検証しないので使わない）
- ロールは `Actor` に入れない。core が DB から読む。ログインしたユーザーの `public.users` の行（ID・`alias_id`・管理者か）は、
  `findMe()`（`src/core/user/find-me.ts`）で引く
- ログインが要らない読み取り（投稿の一覧など）は `Actor | null` を受け取る。ログインしていれば、いいね済みか・自分の投稿かの判定に使う

### 戻り値（`src/core/result.ts`）

| 操作 | 返すもの |
| --- | --- |
| 業務上の失敗がありうる操作（書き込みなど） | `CoreResult<T>`。成功は `ok(value)`、失敗は `fail(code, message, data?)` |
| 読み取り | 値をそのまま返す。対象が無ければ `null`（API は 404 にする）。ID として正しくない値（小数など）も、DB に問い合わせずに `null`（一覧なら空）にする |
| 想定外の失敗（DB の障害など） | **throw する。** 通知とユーザー向けのエラーへの変換は呼び出し側で行う |

- `fail()` の `message` は、ユーザーに見せる日本語のメッセージ。web とアプリで同じ文言を出す
- `fail()` の `data` は、失敗のときにも返したい値（重複していた植物の ID など）。無いことが多い
- エラーのコード `ErrorCode` は、web では今までどおり `ActionErrorCode`（`src/types/common.ts`）の名前でも使える
- `fail()` には `INTERNAL_SERVER_ERROR` を渡せない（型で止めている）。想定外の失敗は throw する決まりのため

### エラーの対応表

| core のエラー | 意味 | Server Action | API |
| --- | --- | --- | --- |
| `AUTH_REQUIRED` | 未ログイン、またはユーザーが存在しない | `AUTH_REQUIRED` | 401 |
| `FORBIDDEN` | 権限がない（管理者専用の操作など） | `FORBIDDEN` | 403 |
| `NOT_FOUND` | 対象がない。**他人のものを操作しようとした場合も `NOT_FOUND` にする**（存在を明かさない。今の `deletePost` と同じ） | `NOT_FOUND` | 404 |
| `VALIDATION_ERROR` | 入力が不正 | `VALIDATION_ERROR` | 400 |
| `ALREADY_EXISTS` | 重複（植物名の正規化キーなど） | `ALREADY_EXISTS` | 409 |
| `RATE_LIMITED` | 回数の上限に達した | `RATE_LIMITED` | 429 |
| （想定外の例外） | DB の障害など。core は throw する | `INTERNAL_SERVER_ERROR` | 500 |

## ファイルの置き方

- **操作を1つずつファイルに置く**: `src/core/<ドメイン>/<動詞>-<名詞>.ts`（例: `neko/list-neko-species.ts`）。
  入力の zod スキーマ、入力と戻り値の型も同じファイルに置く。複数の操作で使う型は `src/core/<ドメイン>/types.ts` に置く
- 同じドメインの複数の操作で使う処理は、そのドメインのファイルに置く（例: 投稿の読み方と変換は `post/post-data.ts`）。
  ドメインをまたぐもの（ID の検証、ページング）は `src/core/` の直下に置く
- **まとめ用の `index.ts`（バレル）は作らない。** 使う側はファイルを直接 import する。
  ブラウザ向けのコンポーネントが core の型や定数を読んだときに、Prisma を使うコードまで一緒に送られないようにするため
- **core が返す型は core に置き、`src/types/*` から再 export する。** モノレポにしたあと、core は web の型を読めなくなるため。
  web の import は今のままでよい（例: `NekoSpecies` は `@/types/neko`、`ActionErrorCode` は `@/types/common` から読める）
- **core の中は相対パスで import する。** `@/` は web の別名で、`packages/core` に移したあとは使えないため。
  Prisma の生成物も `../generated/prisma/client` のように相対パスで読む
- Prisma の生成物からは、型に加えて `Prisma.sql`（生の SQL を組み立てる関数）も使ってよい。植物名の正規化キーと植物の検索が生の SQL を使うため
- `result.ts` は、クライアントのコンポーネントからも読まれる（`ActionErrorCode` として）。DB を使うコードを import しない

## lint で守らせていること

`eslint.config.mjs` で、`src/core/**` にだけ次のルールを効かせています。違反は lint のエラーになり、CI が落ちます。

| ルール | 止めるもの |
| --- | --- |
| `no-restricted-imports` | `next`・`next/*`、`react`・`react-dom`、`@supabase/*`、`@/` で始まる import |
| `import/no-restricted-paths` | `src` のほかの場所（`lib`・`types`・`actions` など）からの import。相対パスで外に出るものも止める。例外は `src/core` と `src/generated` |
| `no-restricted-properties` | `process.env` |

## web から呼ぶ

Server Actions は「ログインの確認 → core の呼び出し → `revalidatePath` と `ActionResult` への変換」だけの薄い層にします。
橋渡しの関数は次のとおりです。

| 関数 | 置き場 | 役割 |
| --- | --- | --- |
| `getPrisma()` | `src/lib/prisma.ts` | core に渡す db を返す。今は Node.js のシングルトンを返すだけ。Workers の経路は移行計画の 2-3 で足す |
| `getActor()` | `src/lib/core-adapter.ts` | `supabase.auth.getUser()` でログインを確かめ、`Actor` を返す。未ログインなら `null` |
| `toActionResult(error)` | `src/lib/core-adapter.ts` | core のエラーを `ActionResult` の失敗に変える。コードとメッセージはそのまま使う |

core の関数と Server Action の名前が同じになるときは、core の方を `〜Core` の別名で import します（例: `import { getPost as getPostCore } from "@/core/post/get-post"`）。

`src/lib/core-adapter.ts` には `"use server"` を付けません。付けると、ここの関数がクライアントから直接呼べるエンドポイントになるためです
（[coding-guidelines.md](../02-development/coding-guidelines.md#use-server-に置いてよいものの判断)）。

### 関数の形

ログインが要る書き込みの例です（投稿の作成。移すのは 1-2b の2つ目の PR）。

```ts
// src/core/post/create-post.ts（core）
import { z } from "zod";
import type { Actor } from "../actor";
import type { Db } from "../db";
import { ErrorCode, fail, ok, type CoreResult } from "../result";
// MAX_POST_IMAGES などの上限（今は src/lib/const.ts）も、移すときに core に置く

export const createPostInput = z.object({
    images: z.array(z.object({ path: z.string(), plantIds: z.array(z.number().int()) })).min(1).max(MAX_POST_IMAGES),
    petIds: z.array(z.number().int()).min(1).max(MAX_POST_PETS),
    comment: z.string().max(MAX_POST_COMMENT_LENGTH).optional(),
});
export type CreatePostInput = z.input<typeof createPostInput>;

export async function createPost(
    db: Db,
    actor: Actor,
    input: CreatePostInput,
): Promise<CoreResult<{ postId: number; revalidate: { plantIds: number[]; aliasId: string } }>> {
    // 型は付けるが、実行時にも必ず検証する（Server Action にも API にも、信用できない値が届く）
    const parsed = createPostInput.safeParse(input);
    if (!parsed.success) return fail(ErrorCode.VALIDATION_ERROR, "入力内容を確認してください。");

    const me = await db.public_users.findUnique({ where: { auth_id: actor.authId } });
    if (!me) return fail(ErrorCode.AUTH_REQUIRED, "ユーザーが見つかりません。");
    // 画像パスの再検証、自分の猫か、植物が実在するか、トランザクションでの作成……
    return ok({ postId, revalidate: { plantIds, aliasId: me.alias_id } });
}
```

```ts
// src/actions/post-action.ts（web。薄い層）
"use server";

export async function createPost(input: CreatePostInput): Promise<ActionResult<{ postId: number }>> {
    try {
        const actor = await getActor();
        if (!actor) return { success: false, code: ActionErrorCode.AUTH_REQUIRED, message: "ログインが必要です。" };

        const result = await createPostCore(getPrisma(), actor, input);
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

ログインの要らない読み取りは、db を渡して値を返すだけです（`getNekoSpecies` の形）。

```ts
// src/actions/neko-action.ts
export async function getNekoSpecies(): Promise<NekoSpecies[]> {
    return listNekoSpecies(getPrisma());
}
```

ログインしていれば使う読み取りは、`getActor()` の結果（未ログインなら `null`）をそのまま渡します。画像のパスは、ここで公開 URL にします。

```ts
// src/actions/post-action.ts
export async function getPost(postId: number): Promise<Post | undefined> {
    const actor = await getActor();
    const post = await getPostCore(getPrisma(), actor, { postId });

    return post ? toPost(post) : undefined; // toPost(): 画像のパスを公開 URL にする
}
```

## テスト

- core のテストは `src/__test__/core/` に置く（Vitest は `src/__test__/` の下しか見ない）
- core は db を引数で受け取るので、`vi.mock("@/lib/prisma")` でモジュールを差し替えず、**モックの db をそのまま渡す**
  （例: `src/__test__/core/neko/list-neko-species.test.ts`）
- 認可は core の中で行うので、core のテストで確かめる（他人のものを操作したら `NOT_FOUND`、など）
- Server Actions のテストは「ログインの確認と、core の結果の変換」だけにする（例: `src/__test__/actions/neko-action.test.ts`）
- 同じドメインのテストで使う DB の行やモックの db は、`src/__test__/core/<ドメイン>/` のファイルにまとめてよい（例: `post/post-fixtures.ts`）
- Workers のランタイムでのテスト（`@cloudflare/vitest-pool-workers` など）は、API を作るときに検討する

## 関連ドキュメント

- [overview.md](./overview.md) — DB への2つの経路と、認可の場所
- [../02-development/coding-guidelines.md](../02-development/coding-guidelines.md#server-actions) — Server Actions の書き方
- [../05-backlog/api-plan.md](../05-backlog/api-plan.md) — API とモノレポの計画
- [../05-backlog/cloudflare-migration-plan.md](../05-backlog/cloudflare-migration-plan.md#1-2-srccore-を作りserver-actions-の中身を移すd1) — core への移行の順番

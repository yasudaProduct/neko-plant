# コーディング規約

`.cursor/rules/neko-plant.mdc` はこのドキュメントを参照します。**規約の正はこのファイルです。**

## ディレクトリの使い分け

| 置き場所 | 何を置くか |
| --- | --- |
| `src/app/<route>/` | そのページでしか使わないコンポーネント |
| `src/components/` | 複数ページで使う共通コンポーネント（shadcn/ui ベース） |
| `src/actions/` | Server Actions（データ取得・変更）。ログインの確認と core の呼び出しだけの薄い層にする |
| `src/core/` | 業務ロジック（DB の読み書き・認可・入力の検証）。Next.js に依存させない（[core.md](../03-architecture/core.md)） |
| `src/lib/` | ユーティリティ、外部サービス連携、定数 |
| `src/hooks/` | カスタムフック |
| `src/contexts/` | React Context |
| `src/types/` | 型定義 |

**最初はページ配下に置き、2箇所目で使うときに `components/` へ上げる**方針です。

## 命名

| 対象 | 規則 | 例 |
| --- | --- | --- |
| コンポーネントファイル | PascalCase | `UserManagement.tsx` |
| ライブラリ・アクション | kebab-case | `plant-identification-action.ts` |
| core の操作 | kebab-case の `<動詞>-<名詞>.ts` を、ドメインのフォルダに置く | `core/neko/list-neko-species.ts` |
| 動的ルート | ブラケット | `[aliasId]`, `[id]` |
| ルートグループ | 丸括弧 | `(auth-pages)` |

## Server Actions

### 認可は自分で書く

**Prisma は RLS をバイパスします。** DB が守ってくれないので、Server Action 内で明示的に検証してください。

```ts
const supabase = await createClient();
const { data: { user } } = await supabase.auth.getUser();  // getSession() は使わない
if (!user) return { success: false, code: ActionErrorCode.AUTH_REQUIRED, ... };
// user.id（auth_id）を使って所有者チェックを行う
```

- `getSession()` は **JWT 署名を検証しない**ため認可に使わない
- 他人のリソースを触れないことを、必ず `where` 句か明示的な比較で担保する
- core に移した処理では、ログインの確認は `getActor()`（`src/lib/core-adapter.ts`。中で `getUser()` を呼ぶ）で行い、
  所有者とロールの確認は core の中で行う（[core.md](../03-architecture/core.md)）

### `"use server"` に置いてよいものの判断

`"use server"` の関数は**クライアントから任意の引数で直接呼べるエンドポイント**になります。

`role` など権限に関わる情報を返す関数は `"use server"` に置かないでください
（例: 管理者かどうかを返す core の `findMe()` は、ページと Server Action の中で呼ぶだけで、Server Action としては export していません）。

### クライアント由来の値は再検証する

特に画像パス。`isValidOwnedImagePath()`（`src/core/storage-path.ts`）を通してください
（[../03-architecture/storage.md](../03-architecture/storage.md#パス偽装への対策) 参照）。

### 戻り値の型

`ActionResult` / `ActionErrorCode`（`src/types/common.ts`）を使い、
成功・失敗とエラーコードを構造化して返します。
`ActionErrorCode` は core のエラーのコード（`ErrorCode`）と同じものです。core が返したエラーは `toActionResult()` で `ActionResult` に変えます。

### core を呼ぶ

業務ロジックは `src/core/` に置きます。Server Action は「`getActor()` でログインを確かめる → `getPrisma()` の db で core を呼ぶ →
`revalidatePath` と `ActionResult` への変換」だけにします。想定外の例外は `try/catch` で受けて `reportError` で通知します。
DB には `getPrisma()` でだけ接続します（`src/lib/prisma.ts` はシングルトンを export しません）。
core のルール（Next.js を import しない、環境変数を読まない、など）と書き方の例は [core.md](../03-architecture/core.md) にあります。

- core は画像を Storage の中のパスで返します。公開 URL にするのは Server Action です（例: `post-action.ts` の `toPost()`）
- core の関数と Server Action の名前が同じになるときは、core の方を `〜Core` の別名で import します（例: `getPost as getPostCore`）

## ページでのデータの読み取り

`generateMetadata`（タイトルや OGP）とページ本体は、Next.js が別々に呼びます。両方で同じ関数を呼ぶと、DB を2回読みます
（Next.js がまとめるのは `fetch` だけで、Prisma の問い合わせはまとめません）。
同じものを読むときは、ページのファイルで React の `cache` で包んだ関数を作り、両方からそれを呼びます。

```tsx
import { cache } from "react";
import { getPost } from "@/actions/post-action";

// generateMetadata とページ本体の両方で使う。1回の表示の中では1回だけ読む
const loadPost = cache(getPost);

// generateMetadata の中でも、ページ本体の中でも
const post = await loadPost(postId);
```

- 結果を使い回すのは1回の表示（React の描画）の中だけです。別のリクエストや別のユーザーには持ち越さないので、
  見る人で変わる値（いいね済みか、自分の投稿か）が混ざることはありません
- 引数は `Object.is` で比べます。数値や文字列を渡します（オブジェクトを渡すと、毎回別の呼び出しとして読みます）
- 1回目が失敗すると、同じ表示の中ではもう一方も同じ失敗になります（読み直しません）
- `cache` を使うのはページのファイル（Server Components）だけにします。Server Actions と Route Handlers は描画の外で動くので効きません。
  core は React に依存させません。テスト（Vitest）は入っている React 18 で動き、`cache` がありません
- 入っている React は 18.3.1 で、型に `cache` がありません。`src/types/react-cache.d.ts` で `cache` の型だけを足しています
  （ページは Next.js に入っている React 19 で動くので、実行するときには `cache` があります）。React 19 に上げたら、このファイルを消します
- 今は `/posts/[id]`・`/plants/[id]`・`/[aliasId]`・`/news/[id]` で使っています

## 定数

マジックナンバーは `src/lib/const.ts` に定義します（枚数上限、文字数上限、画像サイズなど）。
複数箇所で同じ値を使う場合は必ず定数化してください。
ただし、core で使う上限は core に置きます（例: 投稿の上限は `src/core/post/limits.ts`。投稿画面も同じ定数を読みます。
AI 判定の回数の上限の既定値は `src/core/plant-identification/limits.ts`、プロフィールの上限は `src/core/user/limits.ts`、
猫の名前の上限は `src/core/pet/limits.ts`）。画面が読む `limits.ts` には定数だけを置き、DB を使うコードを import しません。
ドメインを core に移すときに、そのドメインの上限も移します。

## スタイリング

- CSS は **Tailwind CSS** で記述する
- 色は `tailwind.config.ts` の**セマンティックトークン**（`primary` / `secondary` / `muted` /
  `destructive` / `accent` など、CSS変数ベース）を使う。個別の色指定（`text-green-600` など）は
  トークンで表現できない場合に限る
- 配色: ヘッダーはブランドの深緑（`#2d5a27`）に白文字、ページの地は `bg-green-50`、カードは白（`bg-white` + `border-border` + `shadow-sm`）。
  主ボタンは `green-600`、リンクと強調する数値は `green-700`、文字は `gray-900`（本文・見出し）/ `gray-600`（補足）/ `gray-500`（メタ情報）。
  共存実績の意味色は緑＝実績あり / グレー＝少数 / オレンジ＝情報なし（`CoexistBadge`）。
  shadcn/ui のトークン（`src/app/globals.css` の `:root`）は既定値のまま（`primary` は濃紺でフッターに使用）で、サイトの緑はトークンにしていない

- **植物名は園芸ラベル型（`.np-label`、左端がとがった札）で示す**。このサービスの目印なので植物名以外には使わない（猫は丸いチップ）。札の色は既定で `green-100`（文字は `green-700`）、変えるときは `[--np-label-bg:...]` を指定する
- 文字のウェイトは 400 / 500 を使う（見出しも 500）。700 は既存ページの強調用に残しているだけ
- アイコンは lucide を `strokeWidth={1.5}`、文中・ボタンは 16px（`size-4`）、いいね・下部タブなど指で押すものは 20px（`size-5`）
- 動きは `transition-colors` などの名前付きプロパティだけにし、イージングは `cubic-bezier(0.22, 1, 0.36, 1)`（Tailwind の既定値に設定済み）
- **レスポンシブ対応は必須**。モバイルは単一カラム、デスクトップは適宜マルチカラム
- shadcn/ui のコンポーネントがある場合はそれを使う（`components.json` で管理）

## エラー表示

ユーザー向けのエラーメッセージは**日本語**で、何をすればよいか分かる文言にします。

```
✗ "Failed to upload image"
✓ "画像のアップロードに失敗しました。時間をおいて再度お試しください。"
```

## 表現のルール（プロダクト固有）

**植物の安全性について「危険」と断定しません。** 投稿がない植物は「情報がない」と表現します。

文言の生成は `src/core/coexistence/rank.ts` に集約されています（web とアプリで同じ文言にするため core に置いています）。
背景は [../01-product/service-description.md](../01-product/service-description.md) §5 を参照してください。

## データベース

**スキーマの正は `supabase/migrations/*.sql`** です。

- `prisma/schema.prisma` は `prisma db pull` で生成される成果物。**手で編集しない**
  （例外は先頭の `generator` / `datasource` ブロックだけ）
- `prisma db push` / `prisma migrate` は**使わない**
- Prisma の型・`Prisma` 名前空間・`PrismaClient` は `#prisma/client`（enum だけなら `#prisma/enums`）から import する。`src/core/` の中も同じ。
  `@prisma/client`・`@/generated/...`・相対パスでは読まない（ESLint のエラーになる。Workers 向けのビルドでこの名前だけを差し替えるため。
  [database.md](../04-operations/database.md#生成されるクライアント)）
- Prisma の3パッケージ（`prisma` / `@prisma/client` / `@prisma/adapter-pg`）は `^` を付けずに同じ版に固定する
- 新規テーブルには原則 RLS を設定し、`supabase/tests/01_rls_structure.sql` も更新する

手順は [../04-operations/database.md](../04-operations/database.md) を参照してください。

## 本番環境の操作

**本番 Supabase への変更操作は事前確認なしに行わないでください。**
MCP 接続で本番プロジェクト（`neko-plant`）を操作できてしまうため、特に注意が必要です。

## GitHub

- リポジトリ: `yasudaProduct/neko-plant`
- プロジェクト管理は GitHub Issues
- PR は `develop` 向け。`main` へのマージで本番デプロイと DB マイグレーションが走ります

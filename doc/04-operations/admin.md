# 管理者機能

## ロール

`users.role` で管理します。既定値は `'user'`。

| ロール | 説明 |
| --- | --- |
| `user` | 一般ユーザー（既定） |
| `admin` | 管理者。`/admin` 配下にアクセスできる |
| `moderator` | ロール値としては受け付けるが、**現在アクセス制御上の特別扱いはない** |

`moderator` は権限の変更で受け付ける値（`src/core/admin/roles.ts` の `USER_ROLES`）に含まれますが、
`/admin` の判定は `role === 'admin'` のみを見ます。実質的に `user` と同じ権限です。

## アクセス制御

**二重にチェックしています。**

| 層 | 場所 | 内容 |
| --- | --- | --- |
| 1. ミドルウェア | `src/lib/supabase/middleware.ts` | `/admin` 配下で `users.role !== 'admin'` なら `/` へリダイレクト |
| 2. core | `src/core/admin/` | ダッシュボードの集計（`getAdminDashboard()`）・ユーザーの一覧（`listUsers()`）・権限の変更（`updateUserRole()`）が、最初に `requireAdmin()` で DB の `role` を確かめる。管理者でなければ何も読み書きせずに `FORBIDDEN` を返す |

管理画面のレイアウト（`src/app/admin/layout.tsx`）も `getActor()` と core の `findMe()` で確かめます。
ページは core が `FORBIDDEN` を返したらトップに移し、Server Action（`src/app/admin/actions.ts`）はエラーをそのまま画面に返します。

ミドルウェアだけでは Server Action の直接呼び出しを防げないため、
**core の中で必ず権限を確認**してください（Prisma は RLS をバイパスします）。

## 画面

| パス | 内容 |
| --- | --- |
| `/admin` | ダッシュボード（最近の投稿など） |
| `/admin/users` | ユーザー一覧・ロール変更（`UserManagement.tsx`） |

## ロールの変更

### 画面から

`/admin/users` で管理者が変更します。Server Action の `updateUserRole()` がログインを確かめ、
core の `updateUserRole()` が 管理者判定 → ロール値のバリデーション → 相手がいるかの確認と更新 を行い、
成功したら Server Action が `revalidatePath("/admin/users")` を呼びます。
失敗したとき（相手のユーザーが消えていた、など）は、理由がトーストに出て、選んだ権限は元に戻ります。

管理者は自分の権限も変えられます。自分を `user` にすると管理画面に入れなくなり、
下の「最初の管理者を作る」と同じく DB を直接更新するまで戻せません。

### 最初の管理者を作る

管理者がいない状態では画面から昇格できません。DB を直接更新します。

```sql
-- ローカル: supabase studio (http://127.0.0.1:54323) の SQL Editor でも可
UPDATE public.users SET role = 'admin' WHERE alias_id = '<対象のalias_id>';
```

本番で行う場合は Supabase ダッシュボードの SQL Editor から実行してください。

> E2E テストの管理者ユーザーは `scripts/e2e-seed.ts` が作成します
> （`E2E_TEST_ADMIN_ADDRESS` / `E2E_TEST_ADMIN_PASSWORD`）。

## モデレーション

**現在、投稿に対する承認フローや通報機能はありません。** 投稿は作成と同時に公開されます。

管理者は `/admin` から投稿を確認できます。不適切な投稿への対応は、
現状 DB / Supabase ダッシュボードからの手動削除になります。

> 旧仕様では `plant_images` に `is_approved` による承認フローがありましたが、
> フォトSNS化改修でテーブルごと廃止されました。

## 問い合わせ窓口

窓口は2系統あります。

| 窓口 | 受け口 | 画面での表示 |
| --- | --- | --- |
| フォーム | Notion のお問い合わせフォーム | `/contact`（iframe 埋め込み + 別窓リンク） |
| メール | `support@neko-and-plant.com` | フッター（全ページ）、`/contact`、`/terms` 第10条、`/privacy` 第7条 |

アドレスは `src/lib/site.ts` の `SUPPORT_EMAIL` に集約しています。
変更するときはこの定数だけを書き換えてください（画面側はすべてここを参照します）。
`e2e/navigation.test.ts` の「問い合わせメールアドレスの表示」はアドレスを直書きしているため、あわせて更新します。

通報機能がない間、投稿の削除依頼や権利侵害の申告もこの窓口で受けることになります。
受信箱を誰が確認するかは運用側で決めておいてください。

## E2E テスト

`admin-protection.test.ts` が `/admin` へのアクセス制御を検証します
（`desktop-admin` プロジェクト、`@admin` タグ）。
`admin-users.test.ts` は、シードの一般ユーザーの権限をモデレーターに変えて再読み込みしても残ることを確かめ、元に戻します。
途中で落ちてもリトライが同じ状態から始まるよう、始める前に DB でその権限を一般ユーザーに戻します（シードも実行のたびに戻します）。

core の確認（管理者でなければ DB の中身を読みも書きもしないこと、など）は、Vitest の `src/__test__/core/admin/` で確かめます。

## 関連ドキュメント

- [../03-architecture/auth.md](../03-architecture/auth.md) — ルート保護
- [../03-architecture/security.md](../03-architecture/security.md) — 管理者かどうかを返す `findMe()` を Server Action にしない理由

# ネコトハ ドキュメント

「猫と植物の暮らし」を共有するフォトSNS。Next.js 16 + Supabase。

## 目的別の入口

| やりたいこと | 読むもの |
| --- | --- |
| **開発を始める** | [02-development/setup.md](./02-development/setup.md) |
| **サービスの狙いを知る** | [01-product/service-description.md](./01-product/service-description.md) |
| **コードの全体像を掴む** | [03-architecture/overview.md](./03-architecture/overview.md) |
| **DBを変更する** | [04-operations/database.md](./04-operations/database.md) |
| **テストを書く・動かす** | [02-development/testing.md](./02-development/testing.md) |
| **用語がわからない** | [01-product/glossary.md](./01-product/glossary.md) |
| **UIの改善候補を確認したい** | [05-backlog/ui-improvement-backlog.md](./05-backlog/ui-improvement-backlog.md) |
| **指標を見て改善を回す** | [04-operations/analytics.md](./04-operations/analytics.md) |
| **本番の異常に気づけるようにする** | [04-operations/monitoring.md](./04-operations/monitoring.md) |
| **アプリ版・API の計画と作業の順番を知る** | [05-backlog/mobile-app-plan.md](./05-backlog/mobile-app-plan.md) |

> **初めて触る場合は [03-architecture/overview.md](./03-architecture/overview.md) の
> 「DBへの2つの経路」を先に読んでください。** Prisma は RLS をバイパスし、Supabase クライアントは
> RLS が適用されるという非対称性が、このプロジェクトの設計全体に効いています。

## 全ドキュメント

### 01-product — なにを作るか

| ファイル | 内容 |
| --- | --- |
| [service-description.md](./01-product/service-description.md) | サービス仕様。コンセプト、ユーザー動線、安全性表現の方針 |
| [glossary.md](./01-product/glossary.md) | 用語集 |

### 02-development — どう作業するか

| ファイル | 内容 |
| --- | --- |
| [setup.md](./02-development/setup.md) | 初回セットアップ手順と環境変数一覧 |
| [commands.md](./02-development/commands.md) | コマンド早見表 |
| [coding-guidelines.md](./02-development/coding-guidelines.md) | コーディング規約 |
| [testing.md](./02-development/testing.md) | Vitest / Playwright / pgTAP |

### 03-architecture — どう作られているか

| ファイル | 内容 |
| --- | --- |
| [overview.md](./03-architecture/overview.md) | 全体構成、DBへの2つの経路、リクエストの流れ |
| [core.md](./03-architecture/core.md) | 業務ロジック（`src/core/`）の設計ルール。web と API で共有し、Next.js に依存させない |
| [data-model.md](./03-architecture/data-model.md) | ER図、テーブル一覧、共存実績の集計 |
| [auth.md](./03-architecture/auth.md) | Supabase Auth、同期トリガー、alias_id の設計 |
| [storage.md](./03-architecture/storage.md) | バケット構成、直接アップロードのフロー |
| [security.md](./03-architecture/security.md) | RLS・ストレージポリシー、防御の三層 |
| [ai-plant-identification.md](./03-architecture/ai-plant-identification.md) | AI植物判定 |

### 04-operations — どう運用するか

| ファイル | 内容 |
| --- | --- |
| [database.md](./04-operations/database.md) | マイグレーション運用ルール |
| [deployment.md](./04-operations/deployment.md) | Vercel + GitHub Actions |
| [admin.md](./04-operations/admin.md) | 管理者機能・モデレーション |
| [analytics.md](./04-operations/analytics.md) | 指標の定義（North Star・転換率）と週次の改善ループ |
| [monitoring.md](./04-operations/monitoring.md) | 死活監視・エラー通知・DBバックアップ・Search Console |

### 05-backlog — 次に何をやるか

| ファイル | 内容 |
| --- | --- |
| [ui-improvement-backlog.md](./05-backlog/ui-improvement-backlog.md) | UIレビューで洗い出した、未対応の改善候補 |
| [growth-backlog.md](./05-backlog/growth-backlog.md) | 本番運用とユーザー獲得の作業リスト（優先順つき） |
| [mobile-app-plan.md](./05-backlog/mobile-app-plan.md) | アプリ版（Expo）の計画。**全体の作業の順番**、ストア審査に必要な機能、アプリ MVP、リリース |
| [api-plan.md](./05-backlog/api-plan.md) | アプリ用 API（別の Worker）と `packages/core` の計画。モノレポ化、JWT の検証 |
| [cloudflare-migration-plan.md](./05-backlog/cloudflare-migration-plan.md) | web のホスティングを Vercel から Cloudflare Workers へ移す計画（進行中。アプリ版と API のために再開） |

### 99-archive — 過去の記録

**現行仕様ではありません。** 完了した改修計画と対応済みの監査レポートを、経緯を残す目的で保管しています。
各ファイル冒頭に現行ドキュメントへの導線があります。

## ドキュメントの運用

- **このディレクトリが詳細ドキュメントの唯一の置き場**です
- ルートの `README.md` はサービス概要と最短の起動手順のみを持ち、詳細はここへ誘導します
- `CLAUDE.md` はAIエージェント向けの要約と絶対ルールで、詳細はここを参照します
- `.cursor/rules/neko-plant.mdc` は [02-development/coding-guidelines.md](./02-development/coding-guidelines.md) を参照します

同じ内容を複数箇所に書かず、**ここを更新すれば全部に効く**状態を保ってください。

### 更新が必要になるタイミング

| 変更 | 更新するドキュメント |
| --- | --- |
| テーブル・ポリシーの追加/変更 | [data-model.md](./03-architecture/data-model.md), [security.md](./03-architecture/security.md) + `supabase/tests/01_rls_structure.sql` |
| 一意インデックス・制約の追加/変更 | [data-model.md](./03-architecture/data-model.md), [database.md](./04-operations/database.md), [security.md](./03-architecture/security.md) + `supabase/tests/01_rls_structure.sql` の第7節と `plan()` |
| マスタデータの追加/変更 | [database.md](./04-operations/database.md#マスタデータの置き場) — 運用マスタはマイグレーション、UGCマスタは `seeds/` |
| 環境変数の追加 | [setup.md](./02-development/setup.md) + `.env.example` |
| npm script の追加 | [commands.md](./02-development/commands.md) |
| CI ワークフローの変更 | [deployment.md](./04-operations/deployment.md) |
| 認証・権限まわりの変更 | [auth.md](./03-architecture/auth.md), [admin.md](./04-operations/admin.md) |
| `src/core/` の決まり（import の境界・戻り値・エラーのコード）や、web との橋渡し（`core-adapter.ts`・`getPrisma()`）の変更、Server Actions の中身を core へ移す | [core.md](./03-architecture/core.md) + `eslint.config.mjs` の core のルール |
| 計測イベント・指標の追加/変更 | [analytics.md](./04-operations/analytics.md) |
| 監視・バックアップ・外部通知の変更 | [monitoring.md](./04-operations/monitoring.md) + [setup.md](./02-development/setup.md) |
| CSP・外部スクリプトの追加 | [security.md](./03-architecture/security.md), [analytics.md](./04-operations/analytics.md) + `src/app/privacy/page.tsx` |

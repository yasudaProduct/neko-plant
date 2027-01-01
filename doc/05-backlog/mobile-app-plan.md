# アプリ版（Expo）の計画

> **ステータス: 計画（2026-12）**。claude.ai での相談で決めた方針を記録したものです。
> 作業の状態は [§2](#2-全体の順番) の表で更新し、実装が入ったものは 01〜04 の現行ドキュメントへ移します。
> API と core の設計は [api-plan.md](./api-plan.md)、web の Cloudflare 移行は [cloudflare-migration-plan.md](./cloudflare-migration-plan.md) にあります。

## 1. 決まったこと

| 項目 | 方針 |
| --- | --- |
| アプリ | **Expo（React Native）** で作る |
| web | Next.js を Vercel から **Cloudflare Workers（OpenNext）** へ移す。既存の [cloudflare-migration-plan.md](./cloudflare-migration-plan.md) を使う |
| API | アプリ用の API を **web とは別の Worker** として立てる。業務ロジックは **`packages/core`** に置き、web（Server Actions）と API で共有する |
| API のフレームワーク | **未定**（Hono など）。web の Cloudflare 移行が終わってから決める。Workers で動くことが前提条件 |
| DB / Auth / Storage | **Supabase のまま**。DB には Hyperdrive 経由で接続する |
| 認証 | Supabase Auth のまま。**Sign in with Apple を追加する（web にも）**。API では JWT を **JWKS で検証**する（JWT 署名鍵へ移行する） |
| 画像 | 今の「Storage へ直接アップロード → パスだけ渡して再検証」をアプリでも使う。アプリ用の縮小画像には、Cloudflare の画像変換が使える（Phase 0 の P8 で確認。料金と制限は [api-plan.md の §4](./api-plan.md#4-画像)。Supabase の画像変換は Pro プラン以上が必要） |

## 2. 全体の順番

| # | 作業 | 詳細 | 状態 |
| --- | --- | --- | --- |
| 0 | 移行計画 Phase 0 の PoC。Prisma を 7.10.1 に固定したままでよいかも確認する | [移行計画](./cloudflare-migration-plan.md) の Phase 0 | **済み（2026-12-12）。移行を進めると判断した**（[結果](./cloudflare-migration-plan.md#phase-0-の結果2026-12-12)）。Prisma の生成物は、Workers 用のビルドのときだけ Workers 用の生成物に差し替える形に決めた（P9。2026-12-13 に Next.js 16 の調査の結果で変更）。Phase 1 に 1-5（Next.js 16 への更新）を足した。P3・P4・P5 はダッシュボードでの確認が残っている |
| 1 | Vercel のまま入れる両対応の変更: 1-1 Prisma 7、1-2 `src/core/` を作り Server Actions の中身を移す、1-3 `after()`、1-4 Notion の fetch、1-5 Next.js 16 への更新 | 移行計画の Phase 1 | **済み（2026-12-22）。すべて本番に出した**。1-1・1-3・1-4（[#136](https://github.com/yasudaProduct/neko-plant/pull/136)）、Next.js の 15.5.29 への更新（[#139](https://github.com/yasudaProduct/neko-plant/pull/139)）、1-5 の Next.js 16.5.2 への更新（[#141](https://github.com/yasudaProduct/neko-plant/pull/141)。1-2 より先に行った）、1-2a〜1-2e（[#144](https://github.com/yasudaProduct/neko-plant/pull/144)・[#148](https://github.com/yasudaProduct/neko-plant/pull/148)・[#150](https://github.com/yasudaProduct/neko-plant/pull/150)・[#153](https://github.com/yasudaProduct/neko-plant/pull/153)・[#155](https://github.com/yasudaProduct/neko-plant/pull/155)・[#157](https://github.com/yasudaProduct/neko-plant/pull/157)・[#159](https://github.com/yasudaProduct/neko-plant/pull/159)・[#161](https://github.com/yasudaProduct/neko-plant/pull/161)）。当初の 1-6（Prisma の生成物）は Phase 2 に移した。本番での確認の記録は[移行計画の 1-2](./cloudflare-migration-plan.md#1-2-srccore-を作りserver-actions-の中身を移すd1) |
| 2 | web の Cloudflare 移行 | 移行計画の Phase 2〜5 | 進行中（2026-12-27 に develop を `cf.neko-and-plant.com` に出し、Phase 3 の検証をした。2026-12-29 に速度の確認を終え、cf. は本番（Vercel）とほぼ同じ速さになった（[結果](./cloudflare-migration-plan.md#速度と制限の確認)）。同じ日にブラウザでの確認も終え、2027-01-01 にエラーの通知（V12）も確かめて、Phase 3 の確認は AI 判定を除いて終わった（[結果](./cloudflare-migration-plan.md#機能の確認の結果)）。AI 判定は Gemini の残高切れで確かめられず、残高を足してから確かめる。2027-01-01 に本番を Workers に切り替えた（[結果](./cloudflare-migration-plan.md#切替の結果2027-01-01)）。Phase 5 の後片付けは、切替の2〜4週間後） |
| 3 | モノレポ化（npm workspaces）。まず `apps/web` と `packages/core` だけ作る。`apps/api` はフレームワークが決まってから | [api-plan.md §3](./api-plan.md#3-モノレポ化) | 未着手 |
| 4 | ストア審査に必要な機能を web に先に入れる（1〜3 と並行してよい） | [§3](#3-ストア審査に必要な機能) | 未着手 |
| 5 | API v1 | [api-plan.md §6](./api-plan.md#6-api-v1) | 未着手 |
| 6 | Expo アプリ MVP | [§4](#4-expo-アプリ-mvp) | 未着手 |
| 7 | リリース | [§5](#5-リリース) | 未着手 |

```
0 PoC ─▶ 1 両対応 ─▶ 2 web の移行 ─▶ 3 モノレポ化 ─▶ 5 API v1 ─▶ 6 アプリ MVP ─▶ 7 リリース
            └──── 4 ストア審査の機能（web に先に入れる。1〜3 と並行）────▶┘
```

- 4 は 5 より前に終える。API v1 で通報・ブロックを出すためと、API の JWKS での検証に署名鍵の移行が必要なため
- 4 を 1-2 と並行して作るときは、`src/core/` ができていれば**最初から core に書く**（後から移す手間を省く）
- 7 の Google Play には 14日間のクローズドテストが要るので、6 の途中からテスターを集め始める（[§5](#5-リリース)）

## 3. ストア審査に必要な機能

アプリの審査より前に **web に先に入れます**。web で運用して直してからアプリに出せるのと、アプリは API 経由で同じ core の機能を使うためです。

### 3.1 何を入れるか

| 機能 | 内容 | 関係する要件 |
| --- | --- | --- |
| 通報 | 投稿とユーザーを通報できる | App Store 1.2: 不快なコンテンツを通報する仕組みと、懸念への迅速な対応 |
| ブロック | ブロックした相手の投稿が、自分のフィード・検索・植物ページ・プロフィールに出なくなる | App Store 1.2: 迷惑なユーザーをブロックできること |
| 管理画面での対応 | `/admin` で通報を確認し、投稿の非表示・削除と、ユーザーの利用停止を行う | App Store 1.2: 規約などに違反するコンテンツを削除するのは開発者の責任 |
| Sign in with Apple | web とアプリの両方に追加する | App Store 4.8: Google などのログインを使うなら、同等の選択肢としてプライバシーに配慮したログイン（名前とメールだけを集める、メールを非公開にできる、など）も用意する |
| JWT 署名鍵への移行 | API が JWKS でトークンを検証できるようにする（[api-plan.md §5](./api-plan.md#5-認証)） | 審査の要件ではなく API の前提 |
| 規約への禁止事項の明記と登録時の同意 | 不適切な投稿と迷惑行為を認めないこと、違反したときの対応（削除・利用停止）、通報とブロックの機能を規約に書く。初回ログイン時に同意を得て記録する | App Store 1.2 の「規約に違反するコンテンツの削除」の基準になる |
| 退会の導線 | アプリの設定画面から退会を始められるようにする | App Store 5.1.1(v): アカウントを作れるアプリは、アプリ内から削除を始められること |

App Store 1.2 には、ほかに「投稿される不適切なコンテンツをフィルタする方法」と「連絡先の公開」があります。
連絡先は `/contact` とフッター（`support@neko-and-plant.com`）で満たしています。
フィルタをどう満たすか（通報されたものの非表示とブロックで足りるか、投稿時の自動チェックを入れるか）は [§6](#6-決めること) で決めます。

Google Play の要件（UGC ポリシー、アカウント削除）は未確認です（[§7](#7-前提の確認状況)）。

### 3.2 通報・ブロック・管理画面（設計の案）

- 新しいテーブルの案: `reports`（通報者、対象の種類と ID、理由、対応の状態、対応者、対応日時）、`user_blocks`（ブロックした人とされた人の組で一意）。
  投稿の非表示とユーザーの利用停止は、`posts` と `users` に列を足す
- **マイグレーションの規則に従う**: 同じマイグレーションで RLS を有効にし、`supabase/tests/01_rls_structure.sql` のテーブル一覧・ポリシー・
  一意インデックス（第7節）・`plan()` を更新する（[database.md](../04-operations/database.md)、[security.md](../03-architecture/security.md)）
- 非表示にした投稿は一覧・検索・詳細に出さず、**共存実績の集計からも外す**（`countCoexistence()`・`getSiteStats()`・植物の一覧の並び替えなど、生 SQL の集計も含む）
- ブロックは見る人ごとの絞り込みで、共存実績の集計には影響させない
- 利用停止は DB の列で判定し、core が書き込みのたびに確かめる（JWT は失効まで有効なため。[api-plan.md §5](./api-plan.md#5-認証)）。
  Supabase Auth 側でもログインを止めるかは実装時に決める
- 通報が届いたら管理者に通知する（今のエラー通知と同じ Webhook の仕組みを使う案）。対応の目安の時間は運用として決める
- `/admin` の権限確認を middleware と Server Action の二重で行う方針は今と同じ（[admin.md](../04-operations/admin.md)）。core に移した後は、core の中でもロールを確かめる

### 3.3 Sign in with Apple

- Apple Developer Program（年額）が必要。iOS アプリの公開にも要るので、先に登録する
- web は Supabase Auth の Apple プロバイダ、iOS アプリはネイティブのサインインを使う。どちらもログイン後は Supabase の JWT になる
- 「メールを非公開」を選んだ人は Apple の中継アドレスで登録される。Google で登録済みの人が Apple でログインしても、同じアカウントにならないことがある（扱いを [§6](#6-決めること) で決める）
- **退会時に Apple のトークンを失効させる**。Apple は「Sign in with Apple を使うアプリは、Sign in with Apple の REST API でユーザーのトークンを失効させるべき」としている
  （Offering account deletion in your app）。Supabase Auth のユーザー削除だけで足りるかは、実装時に確かめる
- web で使う Apple のクライアントシークレットには有効期限がある、とされる（未確認）。あるなら、期限の管理を [monitoring.md](../04-operations/monitoring.md) などの運用に入れる

### 3.4 規約と登録時の同意

- 今の規約（`/terms`）には「4. 禁止事項」がある。ログイン導線には「ログインすると利用規約とプライバシーポリシーに同意したものとみなされます」という文言
  （`src/components/np/LegalConsentNote.tsx`）を出している
- これを、**初回ログイン時に規約を示して同意を得る**形に変える。同意した日時と規約の版を記録し、規約を大きく変えたときに同意を取り直せるようにする
  （`users` に列を足すならスキーマ変更なので、上のマイグレーションの規則に従う）
- 同意するまでは投稿・通報などの書き込みをさせない（core で確かめる）

### 3.5 退会

- 今の退会（`/settings/account` の `deleteUser`）は、Auth のユーザー削除で投稿・猫・いいねをカスケード削除し、Storage の画像も消している。
  Apple の「投稿した写真やコメントを含め、アカウントに紐づくデータを消す」という期待に沿っている
- アプリでは設定画面から退会を始められるようにする。Apple は「手続きの完了に web が必要なら、そのページへ直接リンクする」形も認めているが、
  アプリ内で完結させるか web につなぐかは [§6](#6-決めること) で決める
- Google Play にもアカウント削除の要件がある（未確認。アプリを入れていなくても削除を依頼できる web の URL が要る、とされる）。
  必要なら、ログインしなくても読める「退会の方法」のページを用意する
- [growth-backlog.md](./growth-backlog.md) の G12（本番データでの退会の動作確認）を、アプリの公開前に済ませる

## 4. Expo アプリ MVP

範囲は案です。API v1（[api-plan.md §6](./api-plan.md#6-api-v1)）と一緒に確定します。

| 区分 | 入れるもの（案） |
| --- | --- |
| 閲覧 | フィード、投稿詳細、植物ページ（共存実績）、検索、プロフィール |
| ログイン | Google、Apple（iOS）。メール・パスワードは開発と E2E 用なのでアプリには出さない |
| 投稿 | 写真の選択と縮小 → Storage へ直接アップロード → AI 判定 → 植物と猫のタグ → 投稿 |
| 反応 | いいね |
| 設定 | プロフィールの編集、猫の登録・編集、ログアウト、退会 |
| 審査に必要なもの | 通報、ブロック、規約への同意 |

**MVP に入れないもの（案）**: プッシュ通知、お知らせ（`/news`）、管理画面（web のみ）、オフライン対応

### 守ること

- **安全性の表現は web と同じにする。** 「危険」と断定せず、投稿がない植物は「情報がない」と表現する。
  文言は core にある共存実績のロジック（`src/core/coexistence/rank.ts`）を使う（[service-description.md](../01-product/service-description.md) §5）
- 画像は Storage へ直接アップロードし、API にはパスだけを送る（[api-plan.md §4](./api-plan.md#4-画像)）
- アプリには anon key だけを埋め込む。anon key は公開される前提の鍵で、守りは RLS とストレージポリシーが担う（[security.md](../03-architecture/security.md)）。
  **service role key はアプリに入れない**
- 古い版のアプリが使われ続ける前提で、API の互換性を保つ（[api-plan.md §6](./api-plan.md#6-api-v1)）
- ユーザー向けの文言は日本語にする（web と同じ）

## 5. リリース

| ストア | 必要なこと |
| --- | --- |
| App Store | Apple Developer Program への登録、App Store Connect でのアプリの登録、TestFlight での確認、App のプライバシー（集めるデータの申告）、審査用のアカウント、サポート URL とプライバシーポリシーの URL |
| Google Play | 個人の開発者アカウント。**新規の個人アカウントは、本番公開の前に 12人以上・14日間のクローズドテストが必要**。データ セーフティの申告、アカウント削除の申告、コンテンツのレーティング |

- **テスターを早めに集める。** 14日間のクローズドテストが本番公開の申請の前提になるので、アプリ MVP の途中から声をかけ始める（身近な人、web の既存ユーザー）
- プライバシーポリシー（`/privacy`）をアプリに合わせて更新する（Sign in with Apple、アプリで扱う情報）
- 審査用のアカウントは本番 DB に作ることになる。作ったデータの扱い（審査後に消すか）を決めておく

## 6. 決めること

| # | 項目 | 決める時期 |
| --- | --- | --- |
| M1 | App Store 1.2 の「フィルタ」をどう満たすか（通報による非表示とブロックで足りるか、投稿時の自動チェックを入れるか） | 順番 4 の着手時 |
| M2 | 通報への対応の目安時間と、管理者への通知の方法 | 順番 4 |
| M3 | Google と Apple で別々に登録された同じ人の扱い | 順番 4（Sign in with Apple） |
| M4 | 退会時の Apple のトークン失効をどこで行うか（Supabase Auth で足りるか、自前で REST API を呼ぶか） | 順番 4 |
| M5 | アプリの退会をアプリ内で完結させるか、web の退会ページにつなぐか | 順番 6 |
| M6 | Google ログインの方式（ネイティブの SDK で ID トークンを得るか、ブラウザで OAuth してアプリに戻るか）とセッションの保存先 | 順番 6 |
| M7 | ビルドと配布の方法（EAS Build / Submit を使うか）、OTA 更新（EAS Update）を使うか | 順番 6 |
| M8 | `apps/mobile` をモノレポに入れる時期と、Metro（Expo のバンドラ）の設定 | 順番 6 |
| M9 | アプリ MVP の範囲の確定 | 順番 5 と一緒 |

## 7. 前提の確認状況

| 前提 | 状態 |
| --- | --- |
| App Store Review Guidelines の 1.2（UGC）と、Apple の「Offering account deletion in your app」 | 2026-12-06 に公式ページで確認（[Guidelines](https://developer.apple.com/app-store/review/guidelines/)、[Offering account deletion in your app](https://developer.apple.com/support/offering-account-deletion-in-your-app/)） |
| App Store Review Guidelines の 4.8（ログイン）と 5.1.1(v)（アカウント削除） | 2026-12-06 に要約で確認。着手時に本文を読み直す |
| Google Play の UGC ポリシー、アカウント削除の要件、新規個人アカウントのテスト要件（12人以上・14日間） | **未確認**。この作業環境から Google の公式ヘルプに接続できなかった。12人・14日は claude.ai での相談時の情報 |
| Supabase の JWT 署名鍵・API キー・Apple ログイン | **未確認**。同じく Supabase の公式ドキュメントに接続できなかった |

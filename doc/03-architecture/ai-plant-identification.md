# AI植物判定

投稿フローで、写真から植物名の候補を推定してユーザーに提示する機能です。

**AI は候補を出すだけで、確定はしません。** ユーザーが候補から選ぶか、検索・手入力で決めます。

## プロバイダー抽象化

`src/lib/ai-provider.ts` が **OpenAI 互換の Chat Completions API** を前提に差異を吸収します。
Gemini も OpenAI 互換エンドポイントを提供しているため、メッセージ形式は共通です。

| `AI_PROVIDER` | 既定モデル | APIキー環境変数 |
| --- | --- | --- |
| `gemini`（既定） | `gemini-3.5-flash-lite` | `GEMINI_API_KEY` |
| `openai` | `gpt-4o-mini` | `OPENAI_API_KEY` |
| `mock` | — | 不要 |

`AI_PLANT_ID_MODEL` を設定すると既定モデルを上書きできます。
上書きしている環境では、コードの既定モデルを変えても反映されません。モデルを変えるときは環境変数も確認します。

### mock プロバイダー

`AI_PROVIDER=mock` にすると API を呼ばず固定の候補（パキラ / モンステラ / テスト新規植物）を返します。
**CI の E2E テストはこれを使います**（`.github/workflows/playwright.yml` が `.env.local` に書き込む）。

### 未設定時の挙動

APIキーが未設定なら `getAiProviderConfig()` が `null` を返し、機能は**無効化**されます。
このとき Server Action はエラーではなく**空の候補配列と案内メッセージを返して成功扱い**にします。
AI が使えなくても投稿フロー自体は止まりません。
画面には、写真ごとに「植物を判定できませんでした。下の検索から植物を選択してください。」と出ます（案内メッセージは表示しない）。

### API が失敗したとき

AI の API がエラーを返したときは、Server Action が失敗（「AI判定に失敗しました。時間をおいて再度お試しください。」）を返します。
画面では写真ごとに「AI判定に失敗しました」と出て、検索で植物を選ぶよう案内されます。投稿はそのまま続けられます。
エラーは `reportError` で scope `identifyPlantFromImage.ai` として残り（API の HTTP の状態と応答の本文を含む）、
`ERROR_WEBHOOK_URL` があれば通知も届きます。失敗も1回として数えます（下の「処理の流れ」の 5）。

**判定がすべて失敗するときは、まずログでこのエラーの中身を見ます。**

- 2026-12-29 には、Gemini が HTTP 402（`Your prepayment credits are depleted`）を返していた。Gemini API の前払いの残高が無くなったときの応答で、
  Google AI Studio の Billing で残高を足すと戻る。本番の Worker（検証用の cf. も同じ Worker）と、戻し先の Vercel は同じキーを使っているので、どれも止まる
- 残高を足すまで止めておくなら、API キーの環境変数を外す。上の「未設定時の挙動」になり、エラーの表示・API の呼び出し・通知が止まる
  （Worker は、ダッシュボードの「変数とシークレット」で値を変えて「デプロイ」を押すとすぐ効く。Vercel は環境変数を変えたあとに再デプロイが要る）
- 2027-01-03 には、ローカルで Gemini が HTTP 404（`This model models/gemini-2.5-flash-lite is no longer available to new users`）を返していた。
  モデルの提供が終わったときの応答で、既定モデルを `gemini-3.5-flash-lite` に変えて対応した。モデル一覧の API には使えないモデルも載るので、
  後継のモデルは実際に呼んで確かめる

## 処理の流れ

Server Action は `src/actions/plant-identification-action.ts` の `identifyPlantFromImage` です。
DB を読み書きする処理（2・5・8）は core（`src/core/plant-identification/`）にあり、
AI の API の呼び出しとその前後（画像の確認、応答の JSON の読み取り）は Server Action に残しています
（core は外部サービスを呼ばないため。[core.md](./core.md#core-に置くもの置かないもの)）。

| # | 処理 | 場所 |
| --- | --- | --- |
| 1 | 認証チェック（`getActor()`。中で `getUser()`） | web |
| 2 | レート制限チェック（`plant_identification_logs` を数える） | core: `checkPlantIdentificationLimit` |
| 3 | 画像バリデーション（JPEG/PNG、5MB以下） | web |
| 4 | プロバイダー設定を取得（未設定なら空候補で返す） | web |
| 5 | ★ 実行ログを1件記録する（API呼び出しの「直前」） | core: `recordPlantIdentification` |
| 6 | 画像を base64 data URL 化して Chat Completions へ | web |
| 7 | レスポンスJSONをパースして候補の配列を取り出す | web |
| 8 | 候補を正規化し、既存 plants テーブルと名寄せして `matchedPlant` を付ける | core: `matchIdentifiedPlants` |

**ログの記録が API 呼び出しの直前**なのは意図的です。API が失敗した場合も1回として数えることで、
エラー時の連打によるコスト濫用を防ぎます。
画像が正しくないときと、AI が設定されていないときは記録しません（回数に数えない）。

## レート制限

ユーザー単位で、直近1分と直近24時間の `plant_identification_logs` の件数を数えて判定します
（core の `checkPlantIdentificationLimit`）。既定値は `src/core/plant-identification/limits.ts` にあります。

| 制限 | 既定値 | 目的 |
| --- | --- | --- |
| `AI_IDENTIFY_RATE_LIMIT_PER_MINUTE` | 10回/分 | バースト抑止 |
| `AI_IDENTIFY_RATE_LIMIT_PER_DAY` | 50回/日 | コスト濫用抑止 |

写真ごとに判定するため、**1投稿で最大 `MAX_POST_IMAGES`（3回）消費**します。

同名の環境変数で上書きできます（正の整数のみ有効。E2E で緩めるための仕組み）。
core は環境変数を読まないので、環境変数を読んで上限を決めるのは Server Action です（不正な値なら既定値を使う）。
core は上限を引数で受け取り、正の整数でなければ（0・小数など。上限が効かなくなる値）エラーを投げます。

## 画像の制約

| 制約 | 値 |
| --- | --- |
| 形式 | `image/jpeg`, `image/png` |
| サイズ | 5MB以下（`MAX_IMAGE_BYTES`） |

この画像は Server Action に渡るため、クライアント側で `MAX_PROCESSED_IMAGE_SIZE`（4MB）まで
縮小済みのものが来ます（[storage.md](./storage.md#クライアント側の画像処理) 参照）。

## レスポンスのパース

モデルの出力は不安定なため、多段のフォールバックを持ちます。

**形式の揺れ**（`tryParseJson`）:
1. そのまま `JSON.parse`
2. 最初の `{` 〜 最後の `}` を切り出して再試行
3. 最初の `[` 〜 最後の `]` を切り出して再試行

**キー名の揺れ**: 現行形式は `{"plants":[...]}`。旧形式 `{"candidates":[...]}` と裸の配列も受け付けます。
どれにも当たらなければ候補は0件です。

ここまでが Server Action です。取り出した候補の配列を、core の `matchIdentifiedPlants` が次のように整えます。

- **形のおかしい候補は捨てます。** オブジェクトでないもの、`name` が文字列でないものです（判定全体は失敗にしない）
- 名前を正規化し（[data-model.md](./data-model.md#植物名の正規化と一意制約) の植物名の正規化と同じ）、正規化して空になる名前は捨てます
- `confidence` は数のときだけ 0〜1 に丸めて使います。数でなければ（文字列・`NaN` など）付けません
- 同じ植物が複数写っていても、タグとしては1つなので、**正規化キーで重複を除きます**（先勝ち。大文字小文字だけが違う名前も1つにまとまる）
- 先頭から最大5件（`MAX_IDENTIFIED_PLANTS`）に絞ってから、既存の植物を正規化キーで引いて `matchedPlant` を付けます

## プロンプト

システムプロンプトの要点（実際の文言は `src/actions/plant-identification-action.ts`）:

- 出力は JSON のみ（説明文なし）
- 形式は `{"plants":[{"name":"植物名","confidence":0.0}]}`
- 写真に写っている植物を種類ごとに1件ずつ、最大5件
- 名前は日本語の一般的な呼称を優先
- `confidence` は 0〜1 の小数
- 植物が写っていなければ空配列

## データ

`plant_identification_logs` は `user_id` と `created_at` だけを持ちます。
**画像も判定結果も保存しません**（レート制限のためだけのテーブル）。

RLS ポリシーは1本もなく、`anon` / `authenticated` の権限もゼロです。Prisma 経由でのみアクセスします。

## 関連ドキュメント

- [storage.md](./storage.md) — 画像処理とサイズ上限
- [data-model.md](./data-model.md) — `plant_identification_logs`
- [../99-archive/photo-first-post-with-ai-identification.md](../99-archive/photo-first-post-with-ai-identification.md) — 導入時の改修計画（アーカイブ）

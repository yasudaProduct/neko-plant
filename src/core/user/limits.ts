// ユーザーのプロフィールの上限と、ユーザーID（alias_id）の決まり。
// core の入力の検証と、web のプロフィールの設定（src/app/settings/profile/）で同じ値を使う。
// ブラウザ向けのコンポーネントからも読むので、DB を使うコードを import しない

/** ユーザー名の文字数上限 */
export const MAX_USER_NAME_LENGTH = 20;

/** ユーザーID（alias_id）の文字数上限 */
export const MAX_ALIAS_ID_LENGTH = 10;

/** ユーザーの自己紹介の最大文字数（前後の空白を除いて数える） */
export const MAX_USER_BIO_LENGTH = 300;

/** ユーザーIDに使える文字（半角英字だけ） */
export const ALIAS_ID_PATTERN = /^[a-zA-Z]+$/;

/**
 * プロフィールURL /{aliasId} と衝突するため予約する ID (すべて小文字で保持)。
 * DB のサインアップのトリガー（public.create_user_for_auth()）にも同じ一覧があるので、変えるときは両方を変える
 * （doc/03-architecture/auth.md の「alias_id」）
 */
export const RESERVED_ALIAS_IDS: ReadonlySet<string> = new Set([
    "admin", "api", "auth", "contact", "news", "plants", "posts",
    "privacy", "settings", "signin", "signup", "terms", "zukan",
]);

/** DB の ID（serial。PostgreSQL の integer）の上限 */
export const MAX_ID = 2_147_483_647;

/**
 * DB の ID として正しい値か（1 以上、integer の上限以下の整数）。
 * 外から届いた ID を、DB に問い合わせる前に確かめる。そのまま Prisma に渡すと、
 * 小数は切り捨てた ID の行に当たり（10.5 なら 10）、integer の範囲を超える値は DB の例外になるため
 */
export function isId(value: unknown): value is number {
    return typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= MAX_ID;
}

/**
 * users.role に入れてよい値。
 * moderator は受け付けるだけで、今は特別な権限はない（管理画面に入れるのは admin だけ。doc/04-operations/admin.md）
 */
export const USER_ROLES = ["user", "moderator", "admin"] as const;

export type UserRole = (typeof USER_ROLES)[number];

/** role が空のユーザーの権限（DB の既定値と同じ） */
export const DEFAULT_ROLE: UserRole = "user";

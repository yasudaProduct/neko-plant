/**
 * core の関数を呼ぶ、ログインしたユーザー。
 * 呼び出し側（Server Actions や API）が、署名を検証したうえで作る。
 * web では src/lib/core-adapter.ts の getActor() が supabase.auth.getUser() から作る。
 */
export type Actor = {
    /** Supabase Auth のユーザー ID（JWT の sub）。public.users.auth_id と同じ値 */
    authId: string;
};

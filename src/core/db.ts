// core は db を作らず、引数で受け取る（doc/03-architecture/core.md）。
// web では src/lib/prisma.ts の getPrisma() が、ここの dbOmit を使ってクライアントを作る。
import type { Prisma, PrismaClient } from "../generated/prisma/client";

/**
 * Prisma クライアントの既定の除外列。db を作る側は、必ずこの設定を `omit` に渡す。
 *
 * auth.users のパスワードハッシュ・各種トークンは全クエリで既定除外する。
 * 将来 "use server" や API から auth_users を返しても、アカウント乗っ取りに直結する
 * これらの値が誤ってクライアントへ漏れないようにするための多層防御。
 * web と API の Worker で同じ守りが効くように、core に置いている。
 */
export const dbOmit = {
    auth_users: {
        encrypted_password: true,
        confirmation_token: true,
        recovery_token: true,
        email_change_token_new: true,
        email_change_token_current: true,
        phone_change_token: true,
        reauthentication_token: true,
    },
} as const satisfies Prisma.GlobalOmitConfig;

/**
 * core の関数が受け取る db の型。
 * dbOmit を渡して作ったクライアントだけが合う（素の PrismaClient は型エラーになる）。
 * 除外した列は結果の型からも消える。
 */
export type Db = PrismaClient<never, typeof dbOmit>;

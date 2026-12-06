import { defineConfig } from "prisma/config";

/**
 * Prisma CLI（generate / db pull / validate）の設定。
 * アプリの DB 接続は src/lib/prisma.ts が DATABASE_URL で行い、ここは CLI だけが使う。
 *
 * - スキーマの正は supabase/migrations/*.sql。ここで接続するのは、db pull で schema.prisma を追従させるためだけ
 *   （prisma db push / prisma migrate は使わない。doc/04-operations/database.md）
 * - Prisma 7 の CLI は .env を自動で読まない。npm run db:pull は `dotenv -e .env.local --` を挟んで環境変数を渡す
 * - env() ではなく process.env で読む。env() は未設定だと例外になり、DB の環境変数が無い CI の
 *   npm ci（postinstall の prisma generate）が落ちる。generate は DB に接続しないので未設定でよい
 */
export default defineConfig({
    schema: "prisma/schema.prisma",
    datasource: {
        // db pull はプーラーを通さず、DB に直接つなぐ
        url: process.env.DIRECT_URL ?? process.env.DATABASE_URL,
    },
});

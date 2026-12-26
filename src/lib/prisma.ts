import { PrismaPg } from "@prisma/adapter-pg";
// scripts/e2e-seed.ts（tsx）と e2e/（Playwright）からも読み込まれるので、パスの別名（@/）を使わず相対パスで書く。
// #prisma/client は package.json の imports なので、tsx と Playwright でもそのまま解決できる
import { dbOmit, type Db } from "../core/db";
import { PrismaClient } from "#prisma/client";
import { pgPoolOptions } from "./pg-pool-options";

const prisma = new PrismaClient({
    // Prisma 7 は DB への接続をドライバ（node-postgres）に任せる。
    // 接続文字列の解釈と既定値が Prisma 6 と違うので、pgPoolOptions で今までと同じ動きに揃える
    adapter: new PrismaPg(pgPoolOptions(process.env.DATABASE_URL)),
    log: // https://www.prisma.io/docs/orm/prisma-client/observability-and-logging/logging
        [
            // {
            //     emit: 'stdout',
            //     level: 'query',
            // },
            {
                emit: 'stdout',
                level: 'info',
            },
            {
                emit: 'stdout',
                level: 'warn',
            },
            {
                emit: 'stdout',
                level: 'error',
            },
        ],
    // auth.users のパスワードハッシュ・各種トークンを全クエリで既定除外する設定。
    // API の Worker と同じ守りにするため core に置いている（中身と理由は src/core/db.ts）
    omit: dbOmit,
});

// prisma.$on("query", (e: Prisma.QueryEvent) => {
//     console.log("Query: " + e.query);
//     console.log("Params: " + e.params);
//     console.log("Duration: " + e.duration + "ms");
//     console.log("Target: " + e.target);
// });

/**
 * core に渡す db を返す。DB への接続は、web のどこからでもこれを通す（シングルトンそのものは export しない）。
 * 今は Node.js のシングルトンを返すだけ。
 * Workers では接続をリクエストをまたいで使えないので、移行計画の 2-3 でリクエストごとのクライアントを返す経路を足す。
 */
export function getPrisma(): Db {
    return prisma;
}

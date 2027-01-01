import { getCloudflareContext } from "@opennextjs/cloudflare";
import { PrismaPg } from "@prisma/adapter-pg";
// scripts/e2e-seed.ts（tsx）と e2e/（Playwright）からも読み込まれるので、パスの別名（@/）を使わず相対パスで書く。
// #prisma/client は package.json の imports なので、tsx と Playwright でもそのまま解決できる
import { dbOmit, type Db } from "../core/db";
import { PrismaClient } from "#prisma/client";
import { pgPoolOptions } from "./pg-pool-options";

/**
 * Workers の経路で、1つのリクエストの中で同時に開く DB への接続の上限。
 * Worker が1つのリクエストで同時に開けるソケットは 6 本までなので、それより小さくする
 * （doc/04-operations/database.md#cloudflare-workers-での接続）
 */
const WORKERS_POOL_MAX = 5;
/** 接続を待つ上限。Node.js の経路（pgPoolOptions の既定）と同じ 5 秒 */
const WORKERS_CONNECTION_TIMEOUT_MILLIS = 5_000;

function createClient(adapter: PrismaPg): Db {
    return new PrismaClient({
        // Prisma 7 は DB への接続をドライバ（node-postgres）に任せる
        adapter,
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
        // API の Worker と同じ守りにするため core に置いている（中身と理由は src/core/db.ts）。2つの経路で同じものを使う
        omit: dbOmit,
    });
}

/** Node.js の経路のクライアント。プロセスで1つだけ作る */
let nodeClient: Db | undefined;

/**
 * Workers の経路のクライアント。リクエストごとに作る（キーは Workers の ExecutionContext）。
 * Workers では、あるリクエストで開いた接続を別のリクエストで使えない。
 * リクエストが終われば ExecutionContext ごと捨てられるので、WeakMap にしておけば残らない
 */
const workersClients = new WeakMap<object, Db>();

/** Cloudflare Workers（OpenNext）の上で動いているか。Workers では navigator.userAgent がこの値になる */
function isCloudflareWorkers(): boolean {
    return typeof navigator !== "undefined" && navigator.userAgent === "Cloudflare-Workers";
}

/**
 * core に渡す db を返す。DB への接続は、web のどこからでもこれを通す（クライアントそのものは export しない）。
 *
 * - Node.js（Vercel・next dev・ビルド時の sitemap の事前生成・Vitest・tsx・Playwright）:
 *   DATABASE_URL に繋ぐクライアントを1つだけ作って使い回す。
 *   接続文字列の解釈と既定値が Prisma 6 と違うので、pgPoolOptions で今までと同じ動きに揃える
 * - Cloudflare Workers: Hyperdrive に繋ぐクライアントをリクエストごとに作る。
 *   Hyperdrive が DB への接続を保っているので、作り直しても DB への接続は増えない
 *
 * 経路の決め方と設定の理由は doc/04-operations/database.md#cloudflare-workers-での接続
 */
export function getPrisma(): Db {
    if (!isCloudflareWorkers()) {
        return (nodeClient ??= createClient(new PrismaPg(pgPoolOptions(process.env.DATABASE_URL))));
    }

    // リクエストの外（モジュールの読み込み時など）で呼ぶと、getCloudflareContext() がエラーを投げる。
    // Node.js の経路に逃がすと接続をリクエストをまたいで使い回して壊れるので、エラーのままにする
    const { env, ctx } = getCloudflareContext();
    let client = workersClients.get(ctx);
    if (!client) {
        // バインディングの型（cloudflare-env.d.ts）は Workers の実行環境の型を読み込まないので any になる。ここで使う形を書いておく
        const hyperdrive: { connectionString: string } | undefined = env.HYPERDRIVE;
        if (!hyperdrive) {
            throw new Error("HYPERDRIVE のバインディングがありません。wrangler.jsonc の hyperdrive を確認してください");
        }
        client = createClient(new PrismaPg({
            // Hyperdrive の接続文字列は、そのままドライバに渡す（pgPoolOptions は通さない）。
            // Worker から Hyperdrive までは Cloudflare の中で、DB との間の TLS は Hyperdrive が張る
            connectionString: hyperdrive.connectionString,
            max: WORKERS_POOL_MAX,
            connectionTimeoutMillis: WORKERS_CONNECTION_TIMEOUT_MILLIS,
        }));
        workersClients.set(ctx, client);
    }
    return client;
}

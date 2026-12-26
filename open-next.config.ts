import { defineCloudflareConfig } from "@opennextjs/cloudflare";
import r2IncrementalCache from "@opennextjs/cloudflare/overrides/incremental-cache/r2-incremental-cache";
import memoryQueue from "@opennextjs/cloudflare/overrides/queue/memory-queue";
import d1NextTagCache from "@opennextjs/cloudflare/overrides/tag-cache/d1-next-tag-cache";

/**
 * OpenNext（Cloudflare Workers で動かすためのビルド）の設定。Vercel のビルドには関係しない。
 *
 * キャッシュは OpenNext が用意しているもののうち一番単純な組み合わせにする（移行計画の D4）。
 * キャッシュを使うのは Notion のお知らせ（unstable_cache）と sitemap（ISR）だけなので、
 * Durable Objects を使うキューや、分割したタグキャッシュは使わない。
 * メモリのキューは、時間で古くなった sitemap を作り直すときの重複を Worker のインスタンスの中でしか除かないが、
 * sitemap へのアクセスは少ないので困らない。
 */
const config = defineCloudflareConfig({
    // キャッシュの中身は R2 に置く
    incrementalCache: r2IncrementalCache,
    // revalidatePath でキャッシュを捨てた記録は D1 に置く
    tagCache: d1NextTagCache,
    queue: memoryQueue,
});

export default {
    ...config,
    // Workers 用のビルドでは Prisma の生成物を Workers 用に差し替える（next.config.ts の NEKO_BUILD_TARGET）。
    // ここで渡すので、`npx opennextjs-cloudflare build` をそのまま実行しても（Workers Builds の既定のビルドコマンドでも）差し替わる。
    // 渡し忘れると、Worker の上で最初のクエリが失敗する（doc/04-operations/database.md#workers-向けのビルド）
    buildCommand: "NEKO_BUILD_TARGET=workers npm run build",
};

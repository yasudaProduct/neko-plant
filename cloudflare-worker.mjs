// Cloudflare Workers の入口（wrangler.jsonc の main）。Vercel では使わない。
// OpenNext がビルドで作る .open-next/worker.js を包み、写真の変換（/_next/image）の結果をキャッシュに置く処理を足す
// （OpenNext の説明にある Custom Worker のやり方）。処理は src/lib/workers-image-cache.ts、運用は doc/04-operations/deployment.md#写真のキャッシュ。
// wrangler がこのファイルから .open-next/worker.js までをまとめてバンドルするので、OpenNext のビルドの後でないと動かない
import openNextWorker from "./.open-next/worker.js";
import { withImageCache } from "./src/lib/workers-image-cache.ts";

const worker = {
  fetch: withImageCache(openNextWorker.fetch),
};

export default worker;

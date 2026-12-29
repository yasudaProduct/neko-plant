/**
 * Cloudflare Workers（OpenNext）で、写真の変換（`/_next/image`）の結果をキャッシュに置く。Vercel では使わない。
 *
 * OpenNext は、元の画像の `Cache-Control` に `immutable` があるとき（と `/_next/static/media` の画像）しか応答に
 * `Cache-Control` を付けないので、Supabase Storage の写真は表示のたびに取り直して変換していた（1枚 1〜2 秒）。
 * Worker の入口（リポジトリ直下の `cloudflare-worker.mjs`）で OpenNext の `fetch` を包み、変換した写真を Cache API に置く。
 *
 * - 置く時間とブラウザに残す時間は、本番（Vercel）と同じ 4 時間（Next.js の `images.minimumCacheTTL` の既定）。
 *   2 回目からは `Age` を付けて返すので、ブラウザに残る時間を足しても、元の画像を変えてから最長 4 時間で入れ替わる
 * - 鍵は `url`・`w`・`q` と、OpenNext がブラウザの `Accept` から選ぶ形式（AVIF・WebP・元の形式）
 * - 置くのは 200 の画像だけ。エラーや、`Set-Cookie` の付いた応答は置かない
 * - キャッシュが使えないときは、今までどおり OpenNext に任せる
 *
 * 運用（確かめ方・急いで消すとき）は doc/04-operations/deployment.md#写真のキャッシュ
 */

/**
 * next.config.ts の `images.formats` と同じ並び（テストで突き合わせている）。
 * OpenNext は、この順で最初に `Accept` に含まれる形式で返し、どれも無ければ元の形式で返す。
 */
export const IMAGE_FORMATS = ["image/avif", "image/webp"] as const;

/** 写真の応答に付ける `Cache-Control`。本番（Vercel）と同じ */
export const IMAGE_CACHE_CONTROL = "public, max-age=14400, must-revalidate";

/** Cache API のキャッシュの名前。`Cache-Status` と、まとめて消すときの `Cache-Tag` にも使う */
export const IMAGE_CACHE_NAME = "next-image";

const IMAGE_PATH = "/_next/image";

/** 置いた時刻（ミリ秒）。返すときに `Age` に直して外す */
const STORED_AT_HEADER = "x-image-cache-stored-at";

/** Workers の `ExecutionContext` のうち、ここで使うもの */
export type WaitUntilContext = {
    waitUntil(promise: Promise<unknown>): void;
};

/** Cache API の `Cache` のうち、ここで使うもの */
export type ImageCacheStore = {
    match(key: string): Promise<Response | undefined>;
    put(key: string, response: Response): Promise<void>;
};

export type FetchHandler<Env, Ctx extends WaitUntilContext> = (
    request: Request,
    env: Env,
    ctx: Ctx,
) => Promise<Response>;

type ImageCacheOptions = {
    /** キャッシュを開く。既定は Workers の `caches.open`。テストで差し替える */
    openCache?: () => Promise<ImageCacheStore>;
};

/**
 * OpenNext の `fetch` を包み、`/_next/image` の GET だけキャッシュを通す。ほかのリクエストはそのまま渡す。
 */
export function withImageCache<Env, Ctx extends WaitUntilContext>(
    handler: FetchHandler<Env, Ctx>,
    options: ImageCacheOptions = {},
): FetchHandler<Env, Ctx> {
    const openCache = options.openCache ?? (() => caches.open(IMAGE_CACHE_NAME));

    return async (request, env, ctx) => {
        const key = imageCacheKey(request);
        if (key === null) {
            return handler(request, env, ctx);
        }

        let cache: ImageCacheStore;
        let cached: Response | undefined;
        try {
            cache = await openCache();
            cached = await cache.match(key);
        } catch (error) {
            console.error("[image-cache] キャッシュを読めなかったので、キャッシュを使わずに変換する", error);
            return handler(request, env, ctx);
        }
        if (cached !== undefined) {
            return fromCache(cached);
        }

        const response = await handler(request, env, ctx);
        if (!isCacheable(response)) {
            return withHeaders(response, (headers) => {
                headers.set("Cache-Status", `${IMAGE_CACHE_NAME}; fwd=uri-miss`);
            });
        }

        const toClient = withHeaders(response, (headers) => {
            if (!headers.has("Cache-Control")) {
                headers.set("Cache-Control", IMAGE_CACHE_CONTROL);
            }
        });
        // 本文を2つに分ける。片方をキャッシュに置き、もう片方を返す
        const toStore = toClient.clone();
        // 鍵に形式を入れているので、置くものには Vary を付けない（Cache API が Vary をどう扱うかに頼らない）
        toStore.headers.delete("Vary");
        toStore.headers.set("Cache-Tag", IMAGE_CACHE_NAME);
        toStore.headers.set(STORED_AT_HEADER, String(Date.now()));
        ctx.waitUntil(
            cache.put(key, toStore).catch((error: unknown) => {
                console.error("[image-cache] キャッシュに置けなかった", error);
            }),
        );

        toClient.headers.set("Cache-Status", `${IMAGE_CACHE_NAME}; fwd=uri-miss; stored`);
        return toClient;
    };
}

/**
 * キャッシュの鍵。`/_next/image` の GET で、`url`・`w`・`q` が1つずつあるときだけ作る（ほかは null）。
 * 引数の値が正しいかは OpenNext が確かめる（正しくなければ 400 になり、置かない）。
 */
export function imageCacheKey(request: Request): string | null {
    if (request.method !== "GET") {
        return null;
    }
    const url = new URL(request.url);
    if (url.pathname !== IMAGE_PATH) {
        return null;
    }
    const src = singleParam(url.searchParams, "url");
    const width = singleParam(url.searchParams, "w");
    const quality = singleParam(url.searchParams, "q");
    if (src === null || width === null || quality === null) {
        return null;
    }

    const key = new URL(IMAGE_PATH, url.origin);
    key.searchParams.set("url", src);
    key.searchParams.set("w", width);
    key.searchParams.set("q", quality);
    key.searchParams.set("f", imageFormatFor(request.headers.get("Accept")) ?? "original");
    return key.toString();
}

/** OpenNext と同じ決め方で、返す形式を選ぶ（どれも `Accept` に無ければ null = 元の形式） */
export function imageFormatFor(accept: string | null): (typeof IMAGE_FORMATS)[number] | null {
    const header = accept ?? "";
    return IMAGE_FORMATS.find((format) => header.includes(format)) ?? null;
}

function singleParam(params: URLSearchParams, name: string): string | null {
    const values = params.getAll(name);
    return values.length === 1 ? values[0] : null;
}

function isCacheable(response: Response): boolean {
    const cacheControl = response.headers.get("Cache-Control") ?? "";
    return (
        response.status === 200 &&
        response.body !== null &&
        (response.headers.get("Content-Type") ?? "").startsWith("image/") &&
        !response.headers.has("Set-Cookie") &&
        !/\b(no-store|private)\b/i.test(cacheControl)
    );
}

function fromCache(cached: Response): Response {
    return withHeaders(cached, (headers) => {
        const storedAt = Number(headers.get(STORED_AT_HEADER));
        headers.delete(STORED_AT_HEADER);
        // Cloudflare は取り出すときに Cache-Tag を外すが、手元の模擬（wrangler dev）は付けたまま返すので、ここでも外す
        headers.delete("Cache-Tag");
        if (Number.isFinite(storedAt) && storedAt > 0) {
            headers.set("Age", String(Math.max(0, Math.floor((Date.now() - storedAt) / 1000))));
        }
        headers.set("Vary", "Accept");
        headers.set("Cache-Status", `${IMAGE_CACHE_NAME}; hit`);
    });
}

/** ヘッダを変えた応答を作る（fetch や Cache API の応答のヘッダは変えられないことがあるので、作り直す） */
function withHeaders(response: Response, change: (headers: Headers) => void): Response {
    const headers = new Headers(response.headers);
    change(headers);
    return new Response(response.body, {
        status: response.status,
        statusText: response.statusText,
        headers,
    });
}

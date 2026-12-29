// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import nextConfig from '../../../next.config';
import {
    IMAGE_CACHE_CONTROL,
    IMAGE_FORMATS,
    imageCacheKey,
    withImageCache,
    type ImageCacheStore,
} from '@/lib/workers-image-cache';

// Cloudflare Workers で、写真の変換（/_next/image）の結果を Cache API に置く処理。
// OpenNext の fetch の代わりに、OpenNext と同じ形の応答を返す関数を包んで確かめる。
// 守っていること: 2回目から変換しない / ブラウザが受け取れない形式を返さない / エラーを置かない / キャッシュが壊れても写真は出る

const ORIGIN = 'https://cf.example.test';
const SRC = 'https://project.supabase.co/storage/v1/object/public/posts/user/1/photo.jpg';
/** Chrome・Firefox・新しい Safari（AVIF と WebP を受け取れる） */
const AVIF_ACCEPT = 'image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8';
/** 古い Safari（WebP だけ） */
const WEBP_ACCEPT = 'image/webp,image/png,image/svg+xml,image/*;q=0.8,video/*;q=0.8,*/*;q=0.5';

type ImageRequestOptions = { src?: string; w?: string; q?: string; accept?: string | null; method?: string };

function imageRequest({ src = SRC, w = '640', q = '75', accept = AVIF_ACCEPT, method = 'GET' }: ImageRequestOptions = {}) {
    const url = new URL('/_next/image', ORIGIN);
    url.searchParams.set('url', src);
    url.searchParams.set('w', w);
    url.searchParams.set('q', q);
    return new Request(url, { method, headers: accept === null ? {} : { Accept: accept } });
}

/** OpenNext の createImageResponse と同じヘッダの応答 */
function imageResponse(body: string, contentType = 'image/avif', headers: Record<string, string> = {}) {
    return new Response(body, {
        headers: {
            Vary: 'Accept',
            'Content-Type': contentType,
            'Content-Disposition': 'attachment',
            'Content-Security-Policy': "script-src 'none'; frame-src 'none'; sandbox;",
            ...headers,
        },
    });
}

/** OpenNext と同じく、Accept から形式を選んで「変換」する */
function fakeOpenNext() {
    return vi.fn(async (request: Request) => {
        const accept = request.headers.get('Accept') ?? '';
        const url = new URL(request.url);
        const label = `${url.searchParams.get('url')}|${url.searchParams.get('w')}|${url.searchParams.get('q')}`;
        if (accept.includes('image/avif')) return imageResponse(`avif:${label}`, 'image/avif');
        if (accept.includes('image/webp')) return imageResponse(`webp:${label}`, 'image/webp');
        return imageResponse(`jpeg:${label}`, 'image/jpeg');
    });
}

/** Cache API の代わり。置いたものを、取り出すたびに作り直して返す */
function fakeCache() {
    const entries = new Map<string, { body: ArrayBuffer; status: number; headers: Headers }>();
    const store = {
        match: vi.fn(async (key: string) => {
            const entry = entries.get(key);
            return entry && new Response(entry.body.slice(0), { status: entry.status, headers: entry.headers });
        }),
        put: vi.fn(async (key: string, response: Response) => {
            entries.set(key, { body: await response.arrayBuffer(), status: response.status, headers: new Headers(response.headers) });
        }),
    } satisfies ImageCacheStore;
    return { store, entries };
}

/** Workers の ExecutionContext の代わり。waitUntil に渡された処理を最後に待てるようにする */
function fakeContext() {
    const pending: Promise<unknown>[] = [];
    return {
        ctx: { waitUntil: (promise: Promise<unknown>) => void pending.push(promise) },
        settle: () => Promise.all(pending),
    };
}

function setup(handler = fakeOpenNext()) {
    const { store, entries } = fakeCache();
    const { ctx, settle } = fakeContext();
    const openCache = vi.fn(async () => store);
    const fetchImage = withImageCache(handler, { openCache });
    /** 1回取って、キャッシュに置き終わるまで待つ */
    const get = async (request: Request) => {
        const response = await fetchImage(request, {}, ctx);
        await settle();
        return response;
    };
    return { handler, store, entries, openCache, fetchImage, ctx, get };
}

afterEach(() => {
    vi.restoreAllMocks();
});

describe('withImageCache', () => {
    it('初回は OpenNext に変換させ、本番（Vercel）と同じ Cache-Control を付けて返し、キャッシュに置く', async () => {
        const { handler, store, entries, get } = setup();
        const request = imageRequest();

        const response = await get(request);

        expect(handler).toHaveBeenCalledTimes(1);
        expect(response.status).toBe(200);
        expect(await response.text()).toBe(`avif:${SRC}|640|75`);
        expect(response.headers.get('Cache-Control')).toBe(IMAGE_CACHE_CONTROL);
        expect(response.headers.get('Vary')).toBe('Accept');
        expect(response.headers.get('Cache-Status')).toBe('next-image; fwd=uri-miss; stored');

        expect(store.put).toHaveBeenCalledTimes(1);
        const stored = entries.get(imageCacheKey(request)!);
        expect(stored).toBeDefined();
        expect(new TextDecoder().decode(stored!.body)).toBe(`avif:${SRC}|640|75`);
        expect(stored!.headers.get('Cache-Control')).toBe(IMAGE_CACHE_CONTROL);
        expect(stored!.headers.get('Content-Type')).toBe('image/avif');
        // 鍵に形式を入れているので Vary は置かない。Cache-Status は返すときに付ける
        expect(stored!.headers.has('Vary')).toBe(false);
        expect(stored!.headers.has('Cache-Status')).toBe(false);
        // Cloudflare のダッシュボードから、写真のキャッシュだけをまとめて消せるようにする
        expect(stored!.headers.get('Cache-Tag')).toBe('next-image');
    });

    it('2回目はキャッシュから返して変換しない。置いてからの秒数を Age に入れる（ブラウザに残る時間と合わせて最長 4 時間にする）', async () => {
        const { handler, get } = setup();
        const now = vi.spyOn(Date, 'now').mockReturnValue(1_800_000_000_000);
        await get(imageRequest());

        now.mockReturnValue(1_800_000_000_000 + 90_500);
        const response = await get(imageRequest());

        expect(handler).toHaveBeenCalledTimes(1);
        expect(response.status).toBe(200);
        expect(await response.text()).toBe(`avif:${SRC}|640|75`);
        expect(response.headers.get('Content-Type')).toBe('image/avif');
        expect(response.headers.get('Cache-Control')).toBe(IMAGE_CACHE_CONTROL);
        expect(response.headers.get('Vary')).toBe('Accept');
        expect(response.headers.get('Age')).toBe('90');
        expect(response.headers.get('Cache-Status')).toBe('next-image; hit');
        // 置いた時刻と、消すときのタグは外に出さない（手元の模擬の Cache API はタグを付けたまま返す）
        expect([...response.headers.keys()].filter((name) => name.startsWith('x-image-cache'))).toEqual([]);
        expect(response.headers.has('Cache-Tag')).toBe(false);
    });

    it('ブラウザが受け取れる形式ごとに別に置く（AVIF を受け取れないブラウザに AVIF を返さない）', async () => {
        const { handler, get } = setup();
        const accepts = [AVIF_ACCEPT, WEBP_ACCEPT, '*/*', null];
        const expected = ['image/avif', 'image/webp', 'image/jpeg', 'image/jpeg'];

        for (const accept of accepts) await get(imageRequest({ accept }));
        // Accept が無いときと */* のときは、どちらも元の形式なので同じものを使う
        expect(handler).toHaveBeenCalledTimes(3);

        for (const [index, accept] of accepts.entries()) {
            const response = await get(imageRequest({ accept }));
            expect(response.headers.get('Cache-Status')).toBe('next-image; hit');
            expect(response.headers.get('Content-Type')).toBe(expected[index]);
        }
        expect(handler).toHaveBeenCalledTimes(3);
    });

    it.each([
        ['幅', { w: '1080' }],
        ['画質', { q: '90' }],
        ['元の画像', { src: `${SRC}?v=2` }],
    ])('%sが違えば別に置く', async (_label, options: ImageRequestOptions) => {
        const { handler, get } = setup();

        await get(imageRequest());
        const response = await get(imageRequest(options));

        expect(handler).toHaveBeenCalledTimes(2);
        expect(response.headers.get('Cache-Status')).toBe('next-image; fwd=uri-miss; stored');
    });

    it('OpenNext が付けた Cache-Control（/_next/static/media の画像の immutable）はそのまま使う', async () => {
        const immutable = 'public, max-age=315360000, immutable';
        const { entries, get } = setup(vi.fn(async () => imageResponse('logo', 'image/webp', { 'Cache-Control': immutable })));
        const request = imageRequest({ src: '/_next/static/media/logo.0123abcd.png' });

        const response = await get(request);

        expect(response.headers.get('Cache-Control')).toBe(immutable);
        expect(entries.get(imageCacheKey(request)!)?.headers.get('Cache-Control')).toBe(immutable);
    });

    it.each([
        ['引数の誤り', 400, 'text/plain'],
        ['元の画像が無い', 404, 'text/plain'],
        ['元の画像の取得が時間切れ', 504, 'text/plain'],
        ['Worker のエラー', 500, 'text/plain'],
        ['Content-Type が画像のエラー', 404, 'image/png'],
    ])('エラー（%s、%i）は置かず、次も OpenNext に渡す', async (_label, status, contentType) => {
        const { handler, store, get } = setup(
            vi.fn(async () => new Response('"url" parameter is invalid', { status, headers: { 'Content-Type': contentType } })),
        );

        const response = await get(imageRequest());
        await get(imageRequest());

        expect(response.status).toBe(status);
        expect(await response.text()).toBe('"url" parameter is invalid');
        expect(response.headers.get('Cache-Status')).toBe('next-image; fwd=uri-miss');
        expect(response.headers.has('Cache-Control')).toBe(false);
        expect(store.put).not.toHaveBeenCalled();
        expect(handler).toHaveBeenCalledTimes(2);
    });

    it.each([
        ['画像でない', () => new Response('<html></html>', { headers: { 'Content-Type': 'text/html' } })],
        ['Set-Cookie の付いた', () => imageResponse('avif', 'image/avif', { 'Set-Cookie': 'session=secret' })],
        ['no-store の', () => imageResponse('avif', 'image/avif', { 'Cache-Control': 'no-store' })],
        ['private の', () => imageResponse('avif', 'image/avif', { 'Cache-Control': 'private, max-age=60' })],
    ])('%s応答は置かない', async (_label, respond) => {
        const { store, get } = setup(vi.fn(async () => respond()));

        const response = await get(imageRequest());

        expect(response.status).toBe(200);
        expect(response.headers.get('Cache-Status')).toBe('next-image; fwd=uri-miss');
        expect(store.put).not.toHaveBeenCalled();
    });

    it.each([
        ['POST', () => imageRequest({ method: 'POST' })],
        ['HEAD', () => imageRequest({ method: 'HEAD' })],
        ['ほかのパス', () => new Request(`${ORIGIN}/plants?url=a&w=640&q=75`)],
        ['url が無い', () => new Request(`${ORIGIN}/_next/image?w=640&q=75`)],
        ['w が2つある', () => new Request(`${ORIGIN}/_next/image?url=%2Flogo.png&w=640&w=1080&q=75`)],
        ['q が無い', () => new Request(`${ORIGIN}/_next/image?url=%2Flogo.png&w=640`)],
    ])('キャッシュを通さないリクエスト（%s）は、そのまま OpenNext に渡す', async (_label, makeRequest) => {
        const passthrough = new Response('from OpenNext', { status: 400 });
        const { openCache, store, fetchImage, ctx } = setup(vi.fn(async () => passthrough));

        const response = await fetchImage(makeRequest(), {}, ctx);

        expect(response).toBe(passthrough);
        expect(openCache).not.toHaveBeenCalled();
        expect(store.put).not.toHaveBeenCalled();
    });

    it.each([
        ['開けない', (cache: ImageCacheStore) => vi.fn(async (): Promise<ImageCacheStore> => {
            void cache;
            throw new Error('caches is not defined');
        })],
        ['読めない', (cache: ImageCacheStore) => vi.fn(async (): Promise<ImageCacheStore> => ({
            ...cache,
            match: async () => {
                throw new Error('cache unavailable');
            },
        }))],
    ])('キャッシュを%sときは、キャッシュを使わずに OpenNext の応答を返す', async (_label, makeOpenCache) => {
        const error = vi.spyOn(console, 'error').mockImplementation(() => {});
        const original = imageResponse('avif');
        const handler = vi.fn(async () => original);
        const { store } = fakeCache();
        const { ctx } = fakeContext();
        const fetchImage = withImageCache(handler, { openCache: makeOpenCache(store) });

        const response = await fetchImage(imageRequest(), {}, ctx);

        expect(response).toBe(original);
        expect(handler).toHaveBeenCalledTimes(1);
        expect(error).toHaveBeenCalledWith(expect.stringContaining('[image-cache]'), expect.any(Error));
    });

    it('キャッシュに置けなくても、写真は返す（置く処理の失敗はログに残すだけ）', async () => {
        const error = vi.spyOn(console, 'error').mockImplementation(() => {});
        const { store, get } = setup();
        store.put.mockRejectedValueOnce(new Error('put failed'));

        const response = await get(imageRequest());

        expect(response.status).toBe(200);
        expect(await response.text()).toBe(`avif:${SRC}|640|75`);
        expect(error).toHaveBeenCalledWith(expect.stringContaining('[image-cache]'), expect.any(Error));
    });
});

describe('imageCacheKey', () => {
    it('鍵には url・w・q と形式だけを入れる（OpenNext が見ない引数やヘッダで分けない）', () => {
        const base = imageRequest();
        const withExtra = new Request(`${base.url}&utm_source=x`, {
            headers: { Accept: AVIF_ACCEPT, Cookie: 'session=a', 'User-Agent': 'test' },
        });

        expect(imageCacheKey(withExtra)).toBe(imageCacheKey(base));
        expect(imageCacheKey(base)).toBe(
            `${ORIGIN}/_next/image?url=${encodeURIComponent(SRC)}&w=640&q=75&f=image%2Favif`,
        );
    });
});

describe('IMAGE_FORMATS', () => {
    it('next.config.ts の images.formats と同じ（OpenNext はこの並びで形式を選ぶので、ずれると別の形式を同じ鍵に置いてしまう）', () => {
        expect([...IMAGE_FORMATS]).toEqual(nextConfig.images?.formats);
    });
});

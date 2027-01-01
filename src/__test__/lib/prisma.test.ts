import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { dbOmit } from '@/core/db';
import { pgPoolOptions } from '@/lib/pg-pool-options';

// getPrisma() は、Node.js（Vercel・next dev・ビルド・テスト）では DATABASE_URL に繋ぐクライアントを1つだけ作り、
// Cloudflare Workers では Hyperdrive に繋ぐクライアントをリクエストごとに作る（doc/04-operations/database.md）。
// ここで守っているのは次の3点。
// - Workers では接続をリクエストをまたいで使い回さない（使い回すと Workers がエラーにする）
// - Workers でリクエストの外から呼ばれたら、Node.js の経路に逃がさずエラーにする
// - auth.users の秘匿列の既定除外（dbOmit）が、どちらの経路でも効く

const { getCloudflareContext, PrismaPg, PrismaClient } = vi.hoisted(() => ({
    getCloudflareContext: vi.fn(),
    // new で呼ばれるので、アロー関数ではなく function にする
    PrismaPg: vi.fn(function (this: { options: unknown }, options: unknown) {
        this.options = options;
    }),
    PrismaClient: vi.fn(function (this: { options: unknown }, options: unknown) {
        this.options = options;
    }),
}));

vi.mock('@opennextjs/cloudflare', () => ({ getCloudflareContext }));
vi.mock('@prisma/adapter-pg', () => ({ PrismaPg }));
vi.mock('#prisma/client', () => ({ PrismaClient }));

const DATABASE_URL = 'postgresql://postgres.ref:pass@aws-0-ap-northeast-1.pooler.supabase.com:6543/postgres?pgbouncer=true';
const HYPERDRIVE_URL = 'postgresql://user:pass@hyperdrive.local:5432/postgres';

/** モジュールの中のクライアント（Node.js のシングルトンと、リクエストごとの WeakMap）をテストごとに作り直す */
async function loadGetPrisma() {
    vi.resetModules();
    return (await import('@/lib/prisma')).getPrisma;
}

/** Workers の上で動いているときの navigator にする */
function runOnWorkers() {
    vi.stubGlobal('navigator', { userAgent: 'Cloudflare-Workers' });
}

/** getCloudflareContext() が返すリクエストの context（ctx はリクエストごとに別のオブジェクト） */
function requestContext(env: Record<string, unknown> = { HYPERDRIVE: { connectionString: HYPERDRIVE_URL } }) {
    return { env, ctx: {}, cf: undefined };
}

describe('getPrisma', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        vi.stubEnv('DATABASE_URL', DATABASE_URL);
    });

    afterEach(() => {
        vi.unstubAllGlobals();
        vi.unstubAllEnvs();
    });

    describe('Node.js（Vercel・next dev・ビルド・テスト）', () => {
        it('DATABASE_URL を pgPoolOptions に通して繋ぎ、dbOmit を渡す', async () => {
            const getPrisma = await loadGetPrisma();

            const db = getPrisma();

            expect(PrismaPg).toHaveBeenCalledWith(pgPoolOptions(DATABASE_URL));
            expect(PrismaClient).toHaveBeenCalledTimes(1);
            expect(PrismaClient.mock.calls[0][0]).toMatchObject({
                adapter: PrismaPg.mock.instances[0],
                omit: dbOmit,
            });
            expect(db).toBe(PrismaClient.mock.instances[0]);
        });

        it('クライアントは1つだけ作って使い回す', async () => {
            const getPrisma = await loadGetPrisma();

            expect(getPrisma()).toBe(getPrisma());
            expect(PrismaClient).toHaveBeenCalledTimes(1);
        });

        it('Cloudflare の context は見に行かない', async () => {
            const getPrisma = await loadGetPrisma();

            getPrisma();

            expect(getCloudflareContext).not.toHaveBeenCalled();
        });
    });

    describe('Cloudflare Workers', () => {
        beforeEach(() => {
            runOnWorkers();
        });

        it('Hyperdrive の接続文字列をそのまま渡し、接続数の上限と接続の待ち時間を付ける。dbOmit も渡す', async () => {
            getCloudflareContext.mockReturnValue(requestContext());
            const getPrisma = await loadGetPrisma();

            const db = getPrisma();

            // pgPoolOptions は通さない（Hyperdrive と DB の間の TLS は Hyperdrive が張る）
            expect(PrismaPg).toHaveBeenCalledWith({
                connectionString: HYPERDRIVE_URL,
                max: 5,
                connectionTimeoutMillis: 5_000,
            });
            expect(PrismaClient.mock.calls[0][0]).toMatchObject({
                adapter: PrismaPg.mock.instances[0],
                omit: dbOmit,
            });
            expect(db).toBe(PrismaClient.mock.instances[0]);
        });

        it('同じリクエストの中では、同じクライアントを返す', async () => {
            getCloudflareContext.mockReturnValue(requestContext());
            const getPrisma = await loadGetPrisma();

            expect(getPrisma()).toBe(getPrisma());
            expect(PrismaClient).toHaveBeenCalledTimes(1);
        });

        it('リクエストが変われば、クライアントを作り直す（接続をリクエストをまたいで使わない）', async () => {
            getCloudflareContext.mockReturnValueOnce(requestContext()).mockReturnValueOnce(requestContext());
            const getPrisma = await loadGetPrisma();

            const first = getPrisma();
            const second = getPrisma();

            expect(second).not.toBe(first);
            expect(PrismaClient).toHaveBeenCalledTimes(2);
        });

        it('リクエストの外から呼ばれたら、Node.js の経路に逃がさずエラーにする', async () => {
            getCloudflareContext.mockImplementation(() => {
                throw new Error('getCloudflareContext has been called without having called initOpenNextCloudflareForDev');
            });
            const getPrisma = await loadGetPrisma();

            expect(() => getPrisma()).toThrow('getCloudflareContext');
            expect(PrismaClient).not.toHaveBeenCalled();
        });

        it('HYPERDRIVE のバインディングが無ければ、エラーにする', async () => {
            getCloudflareContext.mockReturnValue(requestContext({}));
            const getPrisma = await loadGetPrisma();

            expect(() => getPrisma()).toThrow('HYPERDRIVE のバインディングがありません');
            expect(PrismaClient).not.toHaveBeenCalled();
        });
    });
});

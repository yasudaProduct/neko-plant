import { describe, it, expect } from 'vitest';
import { pgPoolOptions } from '@/lib/pg-pool-options';

// Prisma 7 の adapter-pg は接続を node-postgres に任せる。node-postgres は Prisma 6 と接続文字列の解釈・既定値が違うため、
// pgPoolOptions で Prisma 6 と同じ動きに揃えている（背景は doc/04-operations/database.md）。
// ここで守っているのは「本番の DB 接続が平文に落ちない」「今の接続文字列のまま繋がる」の2点。
const REMOTE = 'postgresql://postgres.ref:p%40ss@aws-0-ap-northeast-1.pooler.supabase.com:6543/postgres';
const LOCAL = 'postgresql://postgres:postgres@127.0.0.1:54322/postgres';

describe('pgPoolOptions', () => {
    describe('TLS', () => {
        it('遠隔の接続先で TLS の指定が無ければ、暗号化を必須にする（平文に落とさない）', () => {
            expect(pgPoolOptions(`${REMOTE}?pgbouncer=true`).ssl).toEqual({ rejectUnauthorized: false });
        });

        it.each(['prefer', 'require'])(
            'sslmode=%s は Prisma 6 と同じ「暗号化するが証明書は検証しない」になるよう、libpq と同じ解釈にする',
            (mode) => {
                const options = pgPoolOptions(`${REMOTE}?pgbouncer=true&sslmode=${mode}`);
                expect(options.connectionString).toBe(`${REMOTE}?pgbouncer=true&sslmode=${mode}&uselibpqcompat=true`);
                expect(options.ssl).toBeUndefined();
            },
        );

        it.each([
            'sslmode=verify-full',
            'sslmode=disable',
            'sslmode=require&uselibpqcompat=true',
            'sslmode=require&sslrootcert=/ca.pem',
            'sslrootcert=/ca.pem',
        ])('URL に TLS の指定（%s）があれば、そちらに任せる', (query) => {
            const options = pgPoolOptions(`${REMOTE}?${query}`);
            expect(options.ssl).toBeUndefined();
            expect(options.connectionString).toBe(`${REMOTE}?${query}`);
        });

        it.each([LOCAL, 'postgresql://postgres:postgres@localhost:54322/postgres', 'postgresql://u:p@[::1]:5432/db'])(
            'ローカルの接続先（%s）は TLS を付けない（supabase start の DB は TLS を受け付けない）',
            (url) => {
                expect(pgPoolOptions(url).ssl).toBeUndefined();
            },
        );

        it('解釈できない接続文字列は、平文に落とさず暗号化を必須にする', () => {
            expect(pgPoolOptions('not a url').ssl).toEqual({ rejectUnauthorized: false });
        });
    });

    describe('接続数と接続待ち（Prisma 6 の指定を引き継ぐ）', () => {
        it('connection_limit を max に移す', () => {
            expect(pgPoolOptions(`${REMOTE}?pgbouncer=true&connection_limit=1`).max).toBe(1);
        });

        it('connection_limit が無ければ node-postgres の既定に任せる', () => {
            expect(pgPoolOptions(REMOTE).max).toBeUndefined();
        });

        it('connect_timeout（秒）をミリ秒に移し、無ければ Prisma 6 の既定の 5 秒にする', () => {
            expect(pgPoolOptions(`${REMOTE}?connect_timeout=10`).connectionTimeoutMillis).toBe(10_000);
            expect(pgPoolOptions(REMOTE).connectionTimeoutMillis).toBe(5_000);
            expect(pgPoolOptions(`${REMOTE}?connect_timeout=0`).connectionTimeoutMillis).toBe(0);
        });

        it('数値でない指定は無視する', () => {
            const options = pgPoolOptions(`${REMOTE}?connection_limit=abc&connect_timeout=-1`);
            expect(options.max).toBeUndefined();
            expect(options.connectionTimeoutMillis).toBe(5_000);
        });
    });

    it('TLS の補正が要らない接続文字列は、そのまま渡す（認証情報の表記を崩さない）', () => {
        const url = `${REMOTE}?pgbouncer=true`;
        expect(pgPoolOptions(url).connectionString).toBe(url);
    });

    it('DATABASE_URL が無いときも例外にしない（モジュールを読み込んだだけのテストで落とさない）', () => {
        expect(pgPoolOptions(undefined)).toEqual({ connectionString: undefined, connectionTimeoutMillis: 5_000 });
    });
});

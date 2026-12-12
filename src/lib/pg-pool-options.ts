/**
 * DATABASE_URL から node-postgres（@prisma/adapter-pg が使うドライバ）の接続設定を作る。
 *
 * Prisma 6 までは Rust のエンジンが接続文字列を解釈していた。Prisma 7 の adapter-pg は node-postgres に任せるが、
 * node-postgres は Prisma 独自の指定を読まず、既定値も違う。何もしないと次の動きが黙って変わるので、ここで Prisma 6 に揃える。
 *
 * | 項目 | Prisma 6 | node-postgres の既定 | ここでの扱い |
 * | --- | --- | --- | --- |
 * | TLS（sslmode の指定なし） | 試みる（証明書は検証しない） | 平文 | ローカル以外なら暗号化を必須にする（証明書は検証しない） |
 * | sslmode=prefer / require | 暗号化する（証明書は検証しない） | verify-full 扱い（Supabase の証明書で失敗しうる） | uselibpqcompat=true を足して libpq と同じ解釈にする |
 * | connection_limit | 接続数の上限 | 読まない（既定 10） | max に移す |
 * | connect_timeout | 既定 5 秒 | 読まない（無制限） | ミリ秒にして移す。無ければ 5 秒 |
 *
 * それ以外の TLS の指定（disable / verify-full / sslrootcert など）は node-postgres にそのまま任せる。
 * pgbouncer=true は読まれないが、adapter-pg は名前付きのプリペアドステートメントを使わないので、
 * Supavisor のトランザクションモード（6543）でもそのまま動く。
 *
 * 背景は doc/04-operations/database.md の「アプリから DB への接続」。
 */

/**
 * TLS を付けない接続先。ローカルの Supabase（supabase start）の DB は TLS を受け付けない。
 * Docker のサービス名などでローカルの DB に繋ぐときは、URL に sslmode=disable を書く
 */
const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);
/** どれかがあれば、TLS は接続文字列の指定に任せる */
const TLS_PARAMS = ["sslmode", "ssl", "sslrootcert", "sslcert", "sslkey", "uselibpqcompat"];
/** Prisma 6 では「暗号化するが証明書は検証しない」だった sslmode */
const PRISMA6_UNVERIFIED_SSLMODES = new Set(["prefer", "require"]);
/** Prisma 6 の connect_timeout の既定値（秒） */
const DEFAULT_CONNECT_TIMEOUT_SECONDS = 5;

/** new PrismaPg() に渡す node-postgres の Pool の設定（ここで使う項目だけ） */
export type PgPoolOptions = {
    connectionString?: string;
    ssl?: { rejectUnauthorized: boolean };
    max?: number;
    connectionTimeoutMillis: number;
};

export function pgPoolOptions(connectionString: string | undefined): PgPoolOptions {
    const defaultTimeoutMillis = DEFAULT_CONNECT_TIMEOUT_SECONDS * 1000;

    if (!connectionString) {
        // モジュールを読み込んだだけのテストなどで例外にしない（接続するときに node-postgres が失敗する）
        return { connectionString, connectionTimeoutMillis: defaultTimeoutMillis };
    }

    let url: URL;
    try {
        url = new URL(connectionString);
    } catch {
        // 解釈できない接続文字列は平文に落とさず、暗号化を必須にする側に倒す
        return { connectionString, ssl: { rejectUnauthorized: false }, connectionTimeoutMillis: defaultTimeoutMillis };
    }

    const params = url.searchParams;
    const connectTimeoutSeconds = intParam(params.get("connect_timeout"));
    const options: PgPoolOptions = {
        connectionString: withLibpqSslSemantics(connectionString, params),
        // 0 は Prisma 6 と同じく「上限なし」（node-postgres も 0 は無制限）
        connectionTimeoutMillis: connectTimeoutSeconds !== undefined ? connectTimeoutSeconds * 1000 : defaultTimeoutMillis,
    };

    const connectionLimit = intParam(params.get("connection_limit"));
    if (connectionLimit) {
        options.max = connectionLimit;
    }

    if (!TLS_PARAMS.some((key) => params.has(key)) && !LOOPBACK_HOSTS.has(url.hostname)) {
        options.ssl = { rejectUnauthorized: false };
    }

    return options;
}

/**
 * sslmode=prefer / require を、Prisma 6（と libpq）と同じ「暗号化するが証明書は検証しない」にする。
 * URL を組み立て直すと認証情報の表記が変わりうるので、文字列の末尾に足す（sslmode があるので ? は既にある）
 */
function withLibpqSslSemantics(connectionString: string, params: URLSearchParams): string {
    const sslmode = params.get("sslmode");
    const needsLibpqCompat = sslmode !== null
        && PRISMA6_UNVERIFIED_SSLMODES.has(sslmode)
        && !params.has("uselibpqcompat")
        && !params.has("sslrootcert");

    return needsLibpqCompat ? `${connectionString}&uselibpqcompat=true` : connectionString;
}

function intParam(value: string | null): number | undefined {
    return value !== null && /^\d+$/.test(value) ? Number(value) : undefined;
}

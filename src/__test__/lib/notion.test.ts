import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const EMPTY_QUERY_RESPONSE = { object: "list", results: [], next_cursor: null, has_more: false };

type FetchLike = (url: string, init?: RequestInit) => Promise<unknown>;

/**
 * Cloudflare Workers の fetch と同じく、this が違うと失敗する fetch。
 * Notion クライアントは fetch を自分自身を this にして呼ぶので、fetch をそのまま渡すとこの例外になる
 */
function workersLikeFetch() {
    return vi.fn<FetchLike>(function (this: unknown) {
        if (this !== undefined && this !== globalThis) {
            throw new TypeError("Illegal invocation: function called with incorrect `this` reference.");
        }
        return Promise.resolve({
            ok: true,
            status: 200,
            headers: {},
            text: async () => JSON.stringify(EMPTY_QUERY_RESPONSE),
        });
    });
}

describe("getNotionClient", () => {
    beforeEach(() => {
        // getNotionClient はクライアントをモジュールの中に保持するので、テストごとに読み込み直す
        vi.resetModules();
        vi.stubEnv("NOTION_API_KEY", "secret_test");
    });

    afterEach(() => {
        vi.unstubAllEnvs();
        vi.unstubAllGlobals();
    });

    it("Notion への通信に標準の fetch を使う", async () => {
        const fetchMock = workersLikeFetch();
        vi.stubGlobal("fetch", fetchMock);
        const { getNotionClient } = await import("@/lib/notion");

        await getNotionClient().databases.query({ database_id: "news-db" });

        expect(fetchMock).toHaveBeenCalledTimes(1);
        const [url, init] = fetchMock.mock.calls[0];
        expect(url).toBe("https://api.notion.com/v1/databases/news-db/query");
        expect(init?.method).toBe("POST");
        expect((init?.headers as Record<string, string>).authorization).toBe("Bearer secret_test");
    });

    it("fetch を this 無しで呼ぶ（Workers で Illegal invocation にならない）", async () => {
        const fetchMock = workersLikeFetch();
        vi.stubGlobal("fetch", fetchMock);
        const { getNotionClient } = await import("@/lib/notion");

        await expect(getNotionClient().databases.query({ database_id: "news-db" })).resolves.toMatchObject({
            object: "list",
        });
        expect(fetchMock.mock.contexts[0]).toBeUndefined();
    });

    it("NOTION_API_KEY が無ければ、呼び出したときにエラーにする", async () => {
        vi.stubEnv("NOTION_API_KEY", "");
        const { getNotionClient } = await import("@/lib/notion");

        expect(() => getNotionClient()).toThrow("Missing NOTION_API_KEY");
    });
});

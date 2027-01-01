import { describe, it, expect, vi, beforeEach } from "vitest";
import { APIErrorCode, APIResponseError } from "@notionhq/client";

const { notion, reportError, NEWS_DB_ID } = vi.hoisted(() => ({
    notion: {
        databases: { query: vi.fn() },
        pages: { retrieve: vi.fn() },
        blocks: { children: { list: vi.fn() } },
    },
    reportError: vi.fn(),
    NEWS_DB_ID: "11111111-2222-3333-4444-555555555555",
}));

vi.mock("@/lib/notion", () => ({
    getNotionClient: () => notion,
    getNewsDatabaseId: () => NEWS_DB_ID,
}));

// キャッシュせず、毎回そのまま呼ぶ
vi.mock("next/cache", () => ({
    unstable_cache: (fn: unknown) => fn,
}));

vi.mock("next/navigation", () => ({
    notFound: () => {
        throw new Error("NEXT_NOT_FOUND");
    },
}));

vi.mock("@/lib/report-error", () => ({ reportError }));

import { getNews, getNewsById } from "@/actions/news-action";

/** Notion が返す形の ID（ハイフンあり・小文字） */
const PAGE_ID = "0a1b2c3d-4e5f-6a7b-8c9d-0e1f2a3b4c5d";

function newsPage(id: string, databaseId: string = NEWS_DB_ID) {
    return {
        object: "page",
        id,
        parent: { type: "database_id", database_id: databaseId },
        properties: {
            title: { type: "title", title: [{ plain_text: "メンテナンスのお知らせ" }] },
            tag: { type: "select", select: { name: "お知らせ" } },
            create_date: { type: "date", date: { start: "2026-12-01" } },
        },
    };
}

function notionError(code: APIErrorCode, status: number) {
    return new APIResponseError({
        code,
        status,
        message: `Could not find page with ID: ${PAGE_ID}.`,
        headers: {},
        rawBodyText: "{}",
    });
}

beforeEach(() => {
    vi.clearAllMocks();
    notion.databases.query.mockResolvedValue({ results: [newsPage(PAGE_ID)] });
    notion.pages.retrieve.mockResolvedValue(newsPage(PAGE_ID));
    notion.blocks.children.list.mockResolvedValue({
        results: [
            { type: "paragraph", paragraph: { rich_text: [{ plain_text: "1行目" }] } },
            { type: "paragraph", paragraph: { rich_text: [{ plain_text: "2行目" }] } },
        ],
    });
});

describe("getNews", () => {
    it("お知らせDBの一覧を返す", async () => {
        await expect(getNews()).resolves.toEqual([
            {
                id: PAGE_ID,
                title: "メンテナンスのお知らせ",
                content: "",
                tag: "お知らせ",
                create_date: "2026-12-01",
            },
        ]);
        expect(notion.databases.query).toHaveBeenCalledWith(
            expect.objectContaining({ database_id: NEWS_DB_ID }),
        );
    });

    it("Notion から読めないときは通知して空の一覧を返す", async () => {
        const error = new Error("Missing NOTION_API_KEY environment variable");
        notion.databases.query.mockRejectedValue(error);

        await expect(getNews()).resolves.toEqual([]);
        expect(reportError).toHaveBeenCalledWith(error, { scope: "getNews" });
    });
});

describe("getNewsById", () => {
    it("一覧にある ID は、詳細を読んで返す", async () => {
        await expect(getNewsById(PAGE_ID)).resolves.toEqual({
            id: PAGE_ID,
            title: "メンテナンスのお知らせ",
            content: "1行目\n2行目",
            tag: "お知らせ",
            create_date: "2026-12-01",
        });
        expect(reportError).not.toHaveBeenCalled();
    });

    it("大文字やハイフンの無い ID でも、一覧の形の ID で詳細を読む（キャッシュを1つにまとめる）", async () => {
        const variant = PAGE_ID.replace(/-/g, "").toUpperCase();

        await expect(getNewsById(variant)).resolves.toMatchObject({ id: PAGE_ID });
        expect(notion.pages.retrieve).toHaveBeenCalledWith({ page_id: PAGE_ID });
        expect(notion.blocks.children.list).toHaveBeenCalledWith({ block_id: PAGE_ID });
    });

    it("形の違う ID は、Notion に問い合わせずに 404", async () => {
        await expect(getNewsById("not-a-notion-id")).rejects.toThrow("NEXT_NOT_FOUND");
        expect(notion.databases.query).not.toHaveBeenCalled();
        expect(notion.pages.retrieve).not.toHaveBeenCalled();
    });

    it("一覧に無い ID は、詳細を Notion に問い合わせずに 404。通知もしない", async () => {
        await expect(getNewsById("00000000000000000000000000000000")).rejects.toThrow("NEXT_NOT_FOUND");
        expect(notion.pages.retrieve).not.toHaveBeenCalled();
        expect(notion.blocks.children.list).not.toHaveBeenCalled();
        expect(reportError).not.toHaveBeenCalled();
    });

    it.each([
        ["object_not_found（一覧のキャッシュの後に消された）", APIErrorCode.ObjectNotFound, 404],
        ["validation_error", APIErrorCode.ValidationError, 400],
    ])("詳細を読むときに Notion が %s を返したら 404。通知しない", async (_label, code, status) => {
        notion.pages.retrieve.mockRejectedValue(notionError(code, status));

        await expect(getNewsById(PAGE_ID)).rejects.toThrow("NEXT_NOT_FOUND");
        expect(reportError).not.toHaveBeenCalled();
    });

    it("詳細を読むときの Notion の障害は、通知して 500（エラーを投げる）", async () => {
        const error = notionError(APIErrorCode.RateLimited, 429);
        notion.pages.retrieve.mockRejectedValue(error);

        await expect(getNewsById(PAGE_ID)).rejects.toThrow("Failed to fetch news");
        expect(reportError).toHaveBeenCalledWith(error, { scope: "getNewsItem", newsId: PAGE_ID });
    });

    it.each([
        ["Notion の設定が無い", new Error("Missing NOTION_API_KEY environment variable")],
        ["お知らせDB が見つからない（設定の誤り）", notionError(APIErrorCode.ObjectNotFound, 404)],
    ])("一覧が読めないとき（%s）は 404 にせず、通知して 500", async (_label, error) => {
        notion.databases.query.mockRejectedValue(error);

        await expect(getNewsById(PAGE_ID)).rejects.toThrow("Failed to fetch news");
        expect(reportError).toHaveBeenCalledWith(error, { scope: "getNewsItem", newsId: PAGE_ID });
        expect(notion.pages.retrieve).not.toHaveBeenCalled();
    });

    it("お知らせDB 以外のページは 404", async () => {
        notion.pages.retrieve.mockResolvedValue(newsPage(PAGE_ID, "99999999-8888-7777-6666-555555555555"));

        await expect(getNewsById(PAGE_ID)).rejects.toThrow("NEXT_NOT_FOUND");
        expect(notion.blocks.children.list).not.toHaveBeenCalled();
        expect(reportError).not.toHaveBeenCalled();
    });
});

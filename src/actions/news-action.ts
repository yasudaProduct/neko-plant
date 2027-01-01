"use server";

import { unstable_cache } from "next/cache";
import { APIErrorCode, APIResponseError } from "@notionhq/client";
import { getNotionClient, getNewsDatabaseId, NewsItem } from "@/lib/notion";
import { BlockObjectResponse, GetPageResponse, PageObjectResponse } from "@notionhq/client/build/src/api-endpoints";
import { notFound } from "next/navigation";
import { reportError } from "@/lib/report-error";

// Notion API は毎リクエスト叩くには遅い外部依存のため、
// 取得結果を1時間キャッシュする (一覧・詳細・sitemap が共有)
const NEWS_CACHE_REVALIDATE_SECONDS = 3600;

const fetchNewsList = unstable_cache(
    async (): Promise<NewsItem[]> => {
        // ページ送りはしていない（Notion の1回の問い合わせは最大100件）。
        // 詳細ページはこの一覧にある ID だけを開くので、100件を超えると古いお知らせの詳細も 404 になる。超えそうならページ送りを足す
        const response = await getNotionClient().databases.query({
            database_id: getNewsDatabaseId(),
            sorts: [
                {
                    property: "create_date",
                    direction: "descending",
                },
            ],
        });

        return response.results
            .filter((page): page is PageObjectResponse => 'properties' in page && 'parent' in page)
            .map((page) => {
                return {
                    id: page.id,
                    title: page.properties.title.type === 'title' ? page.properties.title.title[0]?.plain_text || "" : "",
                    content: "",
                    tag: page.properties.tag.type === 'select' ? page.properties.tag.select?.name || "" : "",
                    create_date: page.properties.create_date.type === 'date' ? page.properties.create_date.date?.start || "" : "",
                }
            });
    },
    ["news-list"],
    { revalidate: NEWS_CACHE_REVALIDATE_SECONDS },
);

export async function getNews(): Promise<NewsItem[]> {
    try {
        return await fetchNewsList();
    } catch (error) {
        // Notion 側の障害や未設定で /news 全体が落ちないよう、一覧は空として扱う
        // (ページ側は「お知らせはありません」を表示する。sitemap も同様に空でよい)
        reportError(error, { scope: "getNews" });
        return [];
    }
}

/** NotionのID表記ゆれ (ハイフン有無・大文字小文字) を吸収して比較する */
function normalizeNotionId(id: string): string {
    return id.replace(/-/g, "").toLowerCase();
}

// notFound() はキャッシュ関数の外で呼ぶ必要があるため、
// お知らせDB配下のページでない場合は null を返す
const fetchNewsItem = unstable_cache(
    async (id: string): Promise<NewsItem | null> => {
        const notion = getNotionClient();

        const response: GetPageResponse = await notion.pages.retrieve({
            page_id: id,
        });

        if (!("properties" in response)) {
            return null;
        }

        // お知らせDB配下のページ以外は返さない (連携が共有する他ページの読み出し防止)
        if (
            response.parent.type !== "database_id" ||
            normalizeNotionId(response.parent.database_id) !== normalizeNotionId(getNewsDatabaseId())
        ) {
            return null;
        }

        const blocks = await notion.blocks.children.list({ block_id: id });

        return {
            id: response.id,
            title: response.properties.title.type === 'title' ? response.properties.title.title[0]?.plain_text || "" : "",
            content: blocks.results
                .filter((block): block is BlockObjectResponse => "type" in block)
                .map((block) => block.type === "paragraph" ? block.paragraph?.rich_text.map((text) => text.plain_text).join("") : "").join("\n"),
            tag: response.properties.tag.type === 'select' ? response.properties.tag.select?.name || "" : "",
            create_date: response.properties.create_date.type === 'date' ? response.properties.create_date.date?.start || "" : "",
        }
    },
    ["news-item"],
    { revalidate: NEWS_CACHE_REVALIDATE_SECONDS },
);

/**
 * Notion が「そのページは無い」と答えたか。
 * 存在しない・連携に共有されていない（object_not_found）と、ID の形が正しくない（validation_error）
 */
function isNotionNotFound(error: unknown): boolean {
    return (
        APIResponseError.isAPIResponseError(error) &&
        (error.code === APIErrorCode.ObjectNotFound || error.code === APIErrorCode.ValidationError)
    );
}

function failToFetchNews(error: unknown, id: string): never {
    reportError(error, { scope: "getNewsItem", newsId: id });
    throw new Error("Failed to fetch news");
}

export async function getNewsById(id: string): Promise<NewsItem> {
    // Notion のページIDは32桁hex (ハイフン任意)。それ以外は問い合わせずに404
    if (!/^[0-9a-fA-F-]{32,36}$/.test(id)) {
        return notFound();
    }

    // 一覧（1時間キャッシュ。一覧ページ・sitemap と共有）に無い ID は、Notion に問い合わせずに 404 にする。
    // 存在しない ID のたびに Notion に問い合わせると、外から何度でも 500 とエラー通知を起こせてしまう
    // （Notion のエラーの文面に ID が入るので、通知の間引きも効かない）。
    // 一覧が読めないとき（Notion の障害や設定の誤り）は 404 にせず、通知して 500 にする
    let listed: NewsItem | undefined;
    try {
        const list = await fetchNewsList();
        listed = list.find((item) => normalizeNotionId(item.id) === normalizeNotionId(id));
    } catch (error) {
        failToFetchNews(error, id);
    }
    if (!listed) {
        return notFound();
    }

    let news: NewsItem | null;
    try {
        // 一覧の ID（Notion が返した形）で読む。大文字小文字やハイフンの違う URL でも、キャッシュは1つにまとまる
        news = await fetchNewsItem(listed.id);
    } catch (error) {
        // 一覧をキャッシュした後に Notion で消された場合など。通知はしない
        if (isNotionNotFound(error)) {
            return notFound();
        }
        failToFetchNews(error, id);
    }

    if (!news) {
        return notFound();
    }

    return news;
}

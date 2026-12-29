import { Metadata } from "next";
import { cache } from "react";
import { getNewsById } from "@/actions/news-action";
import { SITE_NAME, SITE_URL } from "@/lib/site";
import JsonLd from "@/components/JsonLd";
import Breadcrumbs from "@/components/np/Breadcrumbs";

// generateMetadata とページ本体の両方で使う。1回の表示の中では1回だけ読む
// （React の cache。doc/02-development/coding-guidelines.md#ページでのデータの読み取り）
const loadNews = cache(getNewsById);

export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>;
}): Promise<Metadata> {
  const { id } = await params;
  const news = await loadNews(id);

  const excerpt = news.content.replace(/\s+/g, " ").trim().slice(0, 120);

  return {
    title: news.title,
    description: excerpt || `${SITE_NAME}からのお知らせ「${news.title}」です。`,
    alternates: { canonical: `/news/${news.id}` },
  };
}

export default async function NewsDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const news = await loadNews(id);

  const newsJsonLd = {
    "@context": "https://schema.org",
    "@type": "BlogPosting",
    "@id": `${SITE_URL}/news/${news.id}`,
    mainEntityOfPage: `${SITE_URL}/news/${news.id}`,
    headline: news.title,
    ...(news.create_date ? { datePublished: news.create_date } : {}),
    ...(news.content ? { articleBody: news.content } : {}),
    inLanguage: "ja",
    author: { "@id": `${SITE_URL}/#organization` },
    publisher: { "@id": `${SITE_URL}/#organization` },
  };

  return (
    <div className="max-w-3xl mx-auto px-4 pt-8 pb-12">
      <JsonLd data={newsJsonLd} />
      <Breadcrumbs
        className="mb-4"
        items={[
          { name: "ホーム", href: "/" },
          { name: "お知らせ", href: "/news" },
          { name: news.title },
        ]}
      />
      <h1 className="text-2xl font-bold text-gray-900 mb-5">{news.title}</h1>
      <div className="bg-white rounded-xl border border-border shadow-sm p-5">
        <p className="text-sm text-gray-700 leading-normal whitespace-pre-wrap">{news.content}</p>
      </div>
    </div>
  );
}

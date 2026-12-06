import type { Metadata } from "next";
import "./globals.css";
import Header from "@/components/Header";
import Footer from "@/components/Footer";
import ProgressBar from "@/components/ProgressBar";
import { Toaster } from "@/components/ui/toaster";
import { AuthDialogProvider } from "@/contexts/AuthDialogContext";
import { M_PLUS_Rounded_1c } from "next/font/google";
import { GoogleAnalytics } from "@next/third-parties/google";
import { headers } from "next/headers";
import { SITE_NAME, SITE_URL } from "@/lib/site";
import JsonLd from "@/components/JsonLd";

const RampartOneFont = M_PLUS_Rounded_1c({
  subsets: ["latin"],
  // 見出しは 500。700 は既存ページの強調用に残す
  weight: ["400", "500", "700"],
  // 日本語グリフはCSSのunicode-range分割で遅延取得されるため、
  // フォント到着までテキストを隠さない (FOIT回避)
  display: "swap",
});

export const metadata: Metadata = {
  // 各ページは title にページ名のみを設定する (「 | ネコトハ」は template が付与)
  title: {
    default: `${SITE_NAME} | 猫と植物の共存を、みんなの写真から`,
    template: `%s | ${SITE_NAME}`,
  },
  // 安全の断定はポジティブリスト方針に反するため、
  // 「共存の実績が見える」という事実ベースの説明にする
  description:
    "猫と植物が一緒に写った写真を共有するフォトSNSです。みんなの投稿から、植物ごとに何匹の猫と暮らしているか（共存実績）が見えてきます。危険は断定せず、投稿がない植物は「情報がない」状態として扱います。",
  keywords: "ネコトハ,猫,植物,共存,ペット,観葉植物,猫と暮らす,猫のいる暮らし,フォトSNS",
  authors: [{ name: SITE_NAME }],
  creator: SITE_NAME,
  publisher: SITE_NAME,
  metadataBase: new URL(SITE_URL),
  formatDetection: {
    email: false,
    address: false,
    telephone: false,
  },
  // title / description / url は各ページの解決済みメタデータから継承させる
  // (固定値を書くと全ページが同一の og:title / og:url になってしまう)
  openGraph: {
    type: "website",
    locale: "ja_JP",
    siteName: SITE_NAME,
    // 画像を差し替えるときは上書きせず別名で置く (X / LINE は og:image をURL単位でキャッシュするため)
    // twitter.images はここに書かない: 子ページは twitter を上書きしないので、
    // 書くと投稿・植物ページでも X に共通画像が出てしまう (X は og:image にフォールバックする)
    images: [
      {
        url: "/images/og-image-v2.png",
        width: 1200,
        height: 630,
        alt: SITE_NAME,
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    creator: "@neko_plant",
  },
  robots: {
    index: true,
    follow: true,
    googleBot: {
      index: true,
      follow: true,
      "max-video-preview": -1,
      "max-image-preview": "large",
      "max-snippet": -1,
    },
  },
  // Google Search Console の所有権確認。設定した後も消さないこと (消すと確認が外れる)
  // → doc/04-operations/monitoring.md
  verification: process.env.GOOGLE_SITE_VERIFICATION
    ? { google: process.env.GOOGLE_SITE_VERIFICATION }
    : undefined,
};

// 運営主体とサイト内検索 (/plants?q=) を機械可読化する
const siteJsonLd = {
  "@context": "https://schema.org",
  "@graph": [
    {
      "@type": "Organization",
      "@id": `${SITE_URL}/#organization`,
      name: SITE_NAME,
      url: SITE_URL,
      logo: {
        "@type": "ImageObject",
        url: `${SITE_URL}/images/logo.png`,
        width: 500,
        height: 500,
      },
    },
    {
      "@type": "WebSite",
      "@id": `${SITE_URL}/#website`,
      name: SITE_NAME,
      url: SITE_URL,
      inLanguage: "ja",
      publisher: { "@id": `${SITE_URL}/#organization` },
      potentialAction: {
        "@type": "SearchAction",
        target: {
          "@type": "EntryPoint",
          urlTemplate: `${SITE_URL}/plants?q={search_term_string}`,
        },
        "query-input": "required name=search_term_string",
      },
    },
  ],
};

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const headersList = await headers();
  const nonce = headersList.get("x-nonce") || undefined;

  return (
    <html lang="ja">
      <body className={`${RampartOneFont.className} antialiased`}>
        <JsonLd data={siteJsonLd} />
        <a
          href="#main-content"
          className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-[100] focus:rounded-md focus:bg-white focus:px-4 focus:py-2 focus:text-gray-900 focus:shadow-lg"
        >
          本文へスキップ
        </a>
        <div className="flex flex-col min-h-screen bg-green-50">
          <ProgressBar>
            <AuthDialogProvider>
              <Header />
              <main id="main-content" className="h-full flex-1">{children}</main>
              <Footer />
              <Toaster />
            </AuthDialogProvider>
          </ProgressBar>
        </div>
      </body>
      {process.env.NEXT_PUBLIC_GOOGLE_ANALYTICS_ID && (
        <GoogleAnalytics
          gaId={process.env.NEXT_PUBLIC_GOOGLE_ANALYTICS_ID}
          nonce={nonce}
        />
      )}
    </html>
  );
}

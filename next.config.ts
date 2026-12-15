import type { NextConfig } from "next";

/**
 * Supabase がローカル（`supabase start`。開発と CI の E2E）を指しているか。
 * 本番とプレビューの Supabase は https のホストなので false になる。
 */
function isLocalSupabase(): boolean {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  if (!url) return false;
  try {
    const { hostname } = new URL(url);
    return hostname === "localhost" || hostname === "127.0.0.1";
  } catch {
    return false;
  }
}

const nextConfig: NextConfig = {
  // next dev がリポジトリの直下に AGENTS.md を作るのを止める。
  // エージェント向けの決まりごとは CLAUDE.md と doc/ で管理している
  agentRules: false,
  images: {
    // 対応ブラウザには AVIF → WebP の順で軽量フォーマットを配信する
    formats: ["image/avif", "image/webp"],
    // next/image の quality に使ってよい値。Next.js 16 から既定は [75] だけになり、
    // ほかの値は 400 になる。90 は植物の編集ページ（plants/[id]/edit）で使っている
    qualities: [75, 90],
    // Next.js 16 から、ローカルの IP にある画像は既定で最適化できない（SSRF 対策）。
    // ローカルの Supabase の Storage を使う開発と CI の E2E のときだけ許可する
    dangerouslyAllowLocalIP: isLocalSupabase(),
    remotePatterns: [
      // プレースホルダー画像
      {
        protocol: "https",
        hostname: "placehold.jp",
        port: "",
      },
      // Supabase ストレージ（開発環境: localhost / 127.0.0.1 の両方。
      // CIの supabase status は 127.0.0.1 を返すため両方を許可する）
      {
        protocol: "http",
        hostname: "localhost",
        port: "54321",
        pathname: "/storage/v1/object/public/**",
      },
      {
        protocol: "http",
        hostname: "127.0.0.1",
        port: "54321",
        pathname: "/storage/v1/object/public/**",
      },
      // Supabase ストレージ（本番環境）
      {
        protocol: "https",
        hostname: "zywckgouytajnciajkhk.supabase.co",
        port: "",
        pathname: "/storage/v1/object/public/**",
      },
    ],
  },
  experimental: {
    // next dev が AGENTS.md に Next.js の更新を促す指示を書き込むのを止める
    agentUpgrade: false,
    serverActions: {
      bodySizeLimit: "10mb",
    },
  },

  /**
   * 共通レスポンスヘッダ
   * @returns レスポンスヘッダ
   * 
   */
  async headers() {
    return [
      {
        source: "/(.*)",
        headers: [
          {
            key: "Strict-Transport-Security",
            value: "max-age=31536000; includeSubDomains; preload",
          },
          {
            key: "X-Frame-Options",
            value: "SAMEORIGIN",
          },
          {
            key: "Referrer-Policy",
            value: "strict-origin-when-cross-origin",
          },
          {
            key: "X-Content-Type-Options",
            value: "nosniff",
          },
          {
            key: "Permissions-Policy",
            value: "camera=(), microphone=(), geolocation=()",
          }
        ],
      },
    ];
  },
};

export default nextConfig;

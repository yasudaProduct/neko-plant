import { Metadata } from "next";
import { notFound } from "next/navigation";
import { cache } from "react";
import Link from "next/link";
import { Pencil } from "lucide-react";
import {
  getPublicUserPets,
  getUserPlantCollection,
  getUserProfile,
  getUserStats,
} from "@/actions/user-action";
import { SITE_NAME, SITE_URL } from "@/lib/site";
import JsonLd from "@/components/JsonLd";
import { getPostsByUser } from "@/actions/post-action";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import Breadcrumbs from "@/components/np/Breadcrumbs";
import ProfileTabs from "./ProfileTabs";

// generateMetadata とページ本体の両方で使う。1回の表示の中では、それぞれ1回だけ読む
// （React の cache。doc/02-development/coding-guidelines.md#ページでのデータの読み取り）
const loadUserProfile = cache(getUserProfile);
const loadUserStats = cache(getUserStats);

export async function generateMetadata({
  params,
}: {
  params: Promise<{ aliasId: string }>;
}): Promise<Metadata> {
  const { aliasId } = await params;
  const profile = await loadUserProfile(aliasId);

  if (!profile) {
    return { title: "プロフィール", robots: { index: false } };
  }

  const stats = await loadUserStats(profile.id);

  return {
    title: `${profile.name}さんのプロフィール`,
    description: `${profile.name}さん (@${profile.aliasId}) の猫と植物の暮らし。投稿写真と共存実績を見られます。`,
    alternates: { canonical: `/${profile.aliasId}` },
    openGraph: {
      type: "profile",
      siteName: SITE_NAME,
      locale: "ja_JP",
      url: `/${profile.aliasId}`,
      images: profile.imageSrc
        ? [{ url: profile.imageSrc, alt: `${profile.name}さんのプロフィール画像` }]
        : [{ url: "/images/og-image-v2.png", width: 1200, height: 630, alt: SITE_NAME }],
    },
    // 投稿が無いプロフィールは薄いページなのでインデックスさせない
    robots: stats.postCount === 0 ? { index: false, follow: true } : undefined,
  };
}

export default async function ProfilePage({
  params,
}: {
  params: Promise<{ aliasId: string }>;
}) {
  const { aliasId } = await params;

  const userProfile = await loadUserProfile(aliasId);

  // 存在しないユーザーはトップへの redirect ではなく404を返す (soft 404対策)
  if (!userProfile) {
    notFound();
  }

  const [pets, { posts }, collection, stats] = await Promise.all([
    getPublicUserPets(userProfile.id),
    getPostsByUser(userProfile.id, 1, 30),
    getUserPlantCollection(userProfile.id),
    loadUserStats(userProfile.id),
  ]);

  const isSelf = userProfile.isSelf === true;

  const profileJsonLd = {
    "@context": "https://schema.org",
    "@type": "ProfilePage",
    "@id": `${SITE_URL}/${userProfile.aliasId}`,
    url: `${SITE_URL}/${userProfile.aliasId}`,
    inLanguage: "ja",
    mainEntity: {
      "@type": "Person",
      name: userProfile.name,
      alternateName: `@${userProfile.aliasId}`,
      url: `${SITE_URL}/${userProfile.aliasId}`,
      ...(userProfile.imageSrc ? { image: userProfile.imageSrc } : {}),
    },
  };

  return (
    <div className="max-w-3xl mx-auto px-4 pt-6 pb-12 flex flex-col gap-5">
      <JsonLd data={profileJsonLd} />
      <Breadcrumbs
        items={[
          { name: "ホーム", href: "/" },
          { name: `${userProfile.name}さん` },
        ]}
      />

      {/* プロフィールカード */}
      <div className="bg-white rounded-xl border border-border shadow-sm p-6 flex items-center gap-5 flex-wrap">
        <Avatar className="w-20 h-20">
          <AvatarImage src={userProfile.imageSrc} alt={userProfile.name} />
          <AvatarFallback className="text-2xl">{userProfile.name.charAt(0) || "U"}</AvatarFallback>
        </Avatar>
        <div className="flex flex-col gap-1.5 min-w-0 flex-1">
          <div className="flex items-baseline gap-2 flex-wrap">
            <h1 className="text-2xl font-bold text-gray-900" data-testid="profile-name">
              {userProfile.name}
            </h1>
            <span className="text-sm text-gray-500">@{userProfile.aliasId}</span>
          </div>
          <div className="flex gap-5 pt-1 text-sm text-gray-600">
            <span>
              <strong className="text-gray-900">{stats.postCount}</strong> 投稿
            </span>
            <span>
              <strong className="text-gray-900">{stats.petCount}</strong> 猫
            </span>
            <span>
              <strong className="text-gray-900">{stats.plantCount}</strong> 植物
            </span>
          </div>
          {userProfile.bio && (
            <p className="pt-1 text-sm text-gray-600 whitespace-pre-wrap break-words">
              {userProfile.bio}
            </p>
          )}
        </div>
        {isSelf && (
          <div className="flex gap-2 flex-wrap">
            <Button variant="outline" size="sm" asChild>
              <Link href="/settings/cats">
                <Pencil className="w-3.5 h-3.5" />
                猫プロフィールを編集
              </Link>
            </Button>
            <Button variant="outline" size="sm" asChild>
              <Link href="/settings/profile">
                <Pencil className="w-3.5 h-3.5" />
                プロフィール編集
              </Link>
            </Button>
          </div>
        )}
      </div>

      <ProfileTabs posts={posts} pets={pets ?? []} collection={collection} />
    </div>
  );
}

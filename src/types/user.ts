/**
 * 画面に渡すプロフィール。core の UserProfileData（src/core/user/types.ts）の画像のパスを、
 * 公開 URL にしたもの（src/actions/user-action.ts で変える）
 */
export type UserProfile = {
    id: number;
    aliasId: string;
    name: string;
    imageSrc?: string;
    bio?: string;
    /** 閲覧者自身のプロフィールか (サーバー側で判定。auth_id はクライアントに返さない) */
    isSelf?: boolean;
};


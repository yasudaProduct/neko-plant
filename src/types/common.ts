import type { ErrorCode } from "@/core/result";

// エラーのコードは core に移した（src/core/result.ts）。Server Actions とクライアントは今までの名前で使う
export { ErrorCode as ActionErrorCode } from "@/core/result";

export type ActionResult<T = undefined> = {
    success: true;
    title?: string;
    message?: string;
    data?: T;
} | {
    success: false;
    code: ErrorCode;
    title?: string;
    message?: string;
    data?: T;
};

export type ActionParams<T> = {
    params: T;
};
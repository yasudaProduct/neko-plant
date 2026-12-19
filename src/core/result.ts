/**
 * 業務上のエラーのコード。HTTP のステータスには依存しない。
 * web では src/types/common.ts から ActionErrorCode という名前でも使える。
 * API はステータスに変えて返す（doc/03-architecture/core.md の「エラーの対応表」）。
 */
export enum ErrorCode {
    AUTH_REQUIRED = "AUTH_REQUIRED",
    FORBIDDEN = "FORBIDDEN",
    VALIDATION_ERROR = "VALIDATION_ERROR",
    ALREADY_EXISTS = "ALREADY_EXISTS",
    INTERNAL_SERVER_ERROR = "INTERNAL_SERVER_ERROR",
    NOT_FOUND = "NOT_FOUND",
    RATE_LIMITED = "RATE_LIMITED",
}

/**
 * core が fail() で返してよいコード。
 * 想定外の失敗（DB の障害など）は INTERNAL_SERVER_ERROR を返さずに throw する。
 * 通知と、ユーザー向けのエラーへの変換は呼び出し側で行う。
 */
export type DomainErrorCode = Exclude<ErrorCode, ErrorCode.INTERNAL_SERVER_ERROR>;

export type CoreError<D = undefined> = {
    code: DomainErrorCode;
    /** ユーザーに見せるメッセージ（日本語）。web とアプリで同じ文言を出す */
    message: string;
    /** 失敗のときにも返したい値（重複していた植物の ID など） */
    data?: D;
};

/**
 * 業務上の失敗がありうる操作（書き込みなど）の戻り値。
 * 失敗しない読み取りは値をそのまま返し、対象が無ければ null を返す。
 */
export type CoreResult<T = undefined, D = undefined> =
    | { ok: true; value: T }
    | { ok: false; error: CoreError<D> };

export function ok(): { ok: true; value: undefined };
export function ok<T>(value: T): { ok: true; value: T };
export function ok<T>(value?: T): { ok: true; value: T | undefined } {
    return { ok: true, value };
}

export function fail<D = undefined>(
    code: DomainErrorCode,
    message: string,
    data?: D,
): { ok: false; error: CoreError<D> } {
    return data === undefined
        ? { ok: false, error: { code, message } }
        : { ok: false, error: { code, message, data } };
}

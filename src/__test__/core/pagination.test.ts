import { describe, expect, it } from "vitest";
import {
    clampPage,
    clampPageSize,
    clampSearchQuery,
    DEFAULT_PAGE_SIZE,
    MAX_PAGE_SIZE,
    MAX_SEARCH_QUERY_LENGTH,
} from "@/core/pagination";

describe("clampPage", () => {
    it.each([
        [1, 1],
        [3, 3],
        [2.7, 2],
        [0, 1],
        [-5, 1],
        [Number.NaN, 1],
        [Number.POSITIVE_INFINITY, 1],
    ])("%s は %s にする", (page, expected) => {
        expect(clampPage(page)).toBe(expected);
    });
});

describe("clampPageSize", () => {
    it.each([
        [12, 12],
        [1, 1],
        [0, 1],
        [-1, 1],
        [7.9, 7],
        [MAX_PAGE_SIZE + 1, MAX_PAGE_SIZE],
        [10_000, MAX_PAGE_SIZE],
        [Number.NaN, DEFAULT_PAGE_SIZE],
    ])("%s は %s にする", (pageSize, expected) => {
        expect(clampPageSize(pageSize)).toBe(expected);
    });

    it("上限を渡したら、その上限で丸める", () => {
        expect(clampPageSize(500, 200)).toBe(200);
        expect(clampPageSize(Number.NaN, 5)).toBe(5);
    });
});

describe("clampSearchQuery", () => {
    it("前後の空白を取る", () => {
        expect(clampSearchQuery("  パキラ　")).toBe("パキラ");
    });

    it(`${MAX_SEARCH_QUERY_LENGTH}文字までに切り詰める`, () => {
        expect(clampSearchQuery("あ".repeat(MAX_SEARCH_QUERY_LENGTH + 10))).toBe("あ".repeat(MAX_SEARCH_QUERY_LENGTH));
    });

    it.each([undefined, null, 123, {}])("文字列でない値 (%s) は空 (絞り込みなし) にする", (query) => {
        expect(clampSearchQuery(query)).toBe("");
    });
});

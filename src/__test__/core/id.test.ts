import { describe, expect, it } from "vitest";
import { isId, MAX_ID } from "@/core/id";

describe("isId", () => {
    it.each([1, 42, MAX_ID])("%s は ID として正しい", (value) => {
        expect(isId(value)).toBe(true);
    });

    it.each([0, -1, 1.5, MAX_ID + 1, Number.NaN, Number.POSITIVE_INFINITY, "5", null, undefined])(
        "%s は ID として正しくない",
        (value) => {
            expect(isId(value)).toBe(false);
        },
    );
});

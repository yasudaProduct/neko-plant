import { describe, expect, it } from "vitest";
import { isValidOwnedImagePath } from "@/core/storage-path";

const authId = "0f8e5b3c-1a2b-4c3d-9e8f-123456789abc";

describe("isValidOwnedImagePath", () => {
    it("自分のフォルダの下のパスを通す", () => {
        expect(isValidOwnedImagePath(`${authId}/e2c1a6ab-0000-0000-0000-000000000000/1_post_20260712.jpg`, authId)).toBe(true);
    });

    it.each([
        ["他人のフォルダ", "11111111-2222-3333-4444-555555555555/uuid/1_post.jpg"],
        ["自分の ID で始まる別のフォルダ", `${authId}0/uuid/1_post.jpg`],
        ["フォルダの無いファイル名", `${authId}.jpg`],
        ["親のフォルダへ出る", `${authId}/../other/1_post.jpg`],
        ["空白を含む", `${authId}/uuid/1 post.jpg`],
        ["記号を含む", `${authId}/uuid/1_post@.jpg`],
        ["日本語を含む", `${authId}/uuid/猫.jpg`],
        ["256文字", `${authId}/${"a".repeat(256 - authId.length - 1)}`],
    ])("%sは通さない", (_, path) => {
        expect(isValidOwnedImagePath(path, authId)).toBe(false);
    });

    it("255文字までは通す", () => {
        const path = `${authId}/${"a".repeat(255 - authId.length - 1)}`;

        expect(path).toHaveLength(255);
        expect(isValidOwnedImagePath(path, authId)).toBe(true);
    });
});

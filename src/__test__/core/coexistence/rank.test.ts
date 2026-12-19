import { describe, expect, it } from "vitest";
import { COEXISTENCE_THRESHOLD, getCoexistenceMessage, getCoexistenceRank } from "@/core/coexistence/rank";

describe("getCoexistenceRank", () => {
    it.each([
        [0, "none"],
        [1, "few"],
        [COEXISTENCE_THRESHOLD.SOME - 1, "few"],
        [COEXISTENCE_THRESHOLD.SOME, "some"],
        [COEXISTENCE_THRESHOLD.MANY - 1, "some"],
        [COEXISTENCE_THRESHOLD.MANY, "many"],
    ])("猫が %s 匹なら %s", (catCount, rank) => {
        expect(getCoexistenceRank(catCount)).toBe(rank);
    });
});

describe("getCoexistenceMessage", () => {
    it.each([
        [0, "猫との共存情報がありません"],
        [3, "少数の暮らしが報告されています（3匹）"],
        [10, "10匹の猫と暮らしています"],
        [50, "多くの猫と暮らしています（50匹）"],
    ])("猫が %s 匹なら「%s」", (catCount, message) => {
        expect(getCoexistenceMessage(catCount)).toBe(message);
    });

    it("危険と断定する言葉を使わない (情報が無いときは「情報がない」と表現する)", () => {
        for (const catCount of [0, 1, 10, 50]) {
            expect(getCoexistenceMessage(catCount)).not.toMatch(/危険|有毒|毒/);
        }
    });
});

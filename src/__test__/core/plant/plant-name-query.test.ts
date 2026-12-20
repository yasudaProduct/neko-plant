import { describe, expect, it, vi } from "vitest";
import type { Db } from "@/core/db";
import { findPlantByNameKey, findPlantsByNameKeys } from "@/core/plant/plant-name-query";
import { squish, type RawQuery } from "./plant-fixtures";

/** DB の一意インデックス plants_name_normalized_key の式。インデックスを使わせるため、SQL の中に文字どおり入っていること */
const NAME_KEY_EXPRESSION = "lower(btrim(regexp_replace(normalize(name, NFKC), '\\s+', ' ', 'g')))";

function mockDb(rows: unknown[] = []) {
    const $queryRaw = vi.fn<(query: RawQuery) => Promise<unknown[]>>().mockResolvedValue(rows);
    const db = { $queryRaw } as unknown as Db;
    const query = () => {
        const [call] = $queryRaw.mock.calls[0];
        return { text: squish(call.sql), values: call.values };
    };
    return { db, $queryRaw, query };
}

describe("findPlantByNameKey", () => {
    it("一意インデックスと同じ式で、正規化キー（小文字）が一致する植物を1件返す", async () => {
        const { db, query } = mockDb([{ id: 5, name: "Monstera" }]);

        const plant = await findPlantByNameKey(db, "　ＭＯＮＳＴＥＲＡ　");

        expect(plant).toEqual({ id: 5, name: "Monstera" });
        expect(query().text).toContain(`where ${NAME_KEY_EXPRESSION} = ?`);
        expect(query().values).toEqual(["monstera"]);
        expect(query().text).not.toContain("id <>");
    });

    it("excludeId を渡すと、その植物を除いて探す（編集のときの自分自身）", async () => {
        const { db, query } = mockDb();

        await expect(findPlantByNameKey(db, "パキラ", 7)).resolves.toBeUndefined();
        expect(query().text).toContain("and id <> ?");
        expect(query().values).toEqual(["パキラ", 7]);
    });

    it("キーが空なら DB に問い合わせない", async () => {
        const { db, $queryRaw } = mockDb();

        await expect(findPlantByNameKey(db, "　 ")).resolves.toBeUndefined();
        expect($queryRaw).not.toHaveBeenCalled();
    });
});

describe("findPlantsByNameKeys", () => {
    it("キーの重複と空を除いて一括で照合し、キーから植物を引ける Map を返す", async () => {
        const { db, query } = mockDb([{ id: 5, name: "Monstera", name_key: "monstera" }]);

        const matches = await findPlantsByNameKeys(db, ["Monstera", "ｍｏｎｓｔｅｒａ", "　", "パキラ"]);

        expect(matches).toEqual(new Map([["monstera", { id: 5, name: "Monstera" }]]));
        expect(query().text).toContain(`where ${NAME_KEY_EXPRESSION} in (?,?)`);
        expect(query().values).toEqual(["monstera", "パキラ"]);
    });

    it("照合する名前が無ければ DB に問い合わせない", async () => {
        const { db, $queryRaw } = mockDb();

        await expect(findPlantsByNameKeys(db, ["", "　"])).resolves.toEqual(new Map());
        expect($queryRaw).not.toHaveBeenCalled();
    });
});

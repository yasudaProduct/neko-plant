import { describe, expect, it, vi } from "vitest";
import type { Db } from "@/core/db";
import { listNekoSpecies } from "@/core/neko/list-neko-species";

// core は db を引数で受け取るので、vi.mock でモジュールを差し替えずに、モックの db をそのまま渡す
function mockDb(rows: unknown[]) {
    const findMany = vi.fn().mockResolvedValue(rows);
    const db = { neko: { findMany } } as unknown as Db;
    return { db, findMany };
}

describe("listNekoSpecies", () => {
    it("猫種を id と名前だけにして返す", async () => {
        const { db } = mockDb([
            { id: 1, name: "テスト猫1", created_at: new Date(), image: null },
            { id: 2, name: "テスト猫2", created_at: new Date(), image: null },
        ]);

        const result = await listNekoSpecies(db);

        expect(result).toEqual([
            { id: 1, name: "テスト猫1" },
            { id: 2, name: "テスト猫2" },
        ]);
    });

    it("id と名前だけを、名前の順で読む", async () => {
        const { db, findMany } = mockDb([]);

        await listNekoSpecies(db);

        expect(findMany).toHaveBeenCalledWith({
            select: { id: true, name: true },
            orderBy: { name: "asc" },
        });
    });

    it("猫種が無ければ空の配列を返す", async () => {
        const { db } = mockDb([]);

        await expect(listNekoSpecies(db)).resolves.toEqual([]);
    });
});

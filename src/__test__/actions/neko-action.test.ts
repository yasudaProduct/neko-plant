import { beforeEach, describe, expect, it, vi } from "vitest";
import { getNekoSpecies } from "@/actions/neko-action";
import type { Db } from "@/core/db";
import { listNekoSpecies } from "@/core/neko/list-neko-species";
import { getPrisma } from "@/lib/prisma";

// 猫種の一覧の中身は core のテスト（src/__test__/core/neko/）で確かめる。
// ここでは、getPrisma() の db を core に渡して、その結果を返すことだけを見る
vi.mock("@/lib/prisma", () => ({
    getPrisma: vi.fn(),
}));

vi.mock("@/core/neko/list-neko-species", () => ({
    listNekoSpecies: vi.fn(),
}));

describe("Neko Actions", () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    describe("getNekoSpecies", () => {
        it("getPrisma() の db で core の猫種の一覧を呼び、その結果を返す", async () => {
            // Arrange
            const db = {} as Db;
            vi.mocked(getPrisma).mockReturnValue(db);
            const species = [
                { id: 1, name: "テスト猫1" },
                { id: 2, name: "テスト猫2" },
            ];
            vi.mocked(listNekoSpecies).mockResolvedValue(species);

            // Act
            const result = await getNekoSpecies();

            // Assert
            expect(listNekoSpecies).toHaveBeenCalledWith(db);
            expect(result).toEqual(species);
        });
    });
});

"use server";

import { listNekoSpecies } from "@/core/neko/list-neko-species";
import { getPrisma } from "@/lib/prisma";
import type { NekoSpecies } from "@/types/neko";

export async function getNekoSpecies(): Promise<NekoSpecies[]> {
    return listNekoSpecies(getPrisma());
}

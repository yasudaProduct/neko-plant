"use server";

import { revalidatePath } from "next/cache";
import { findMe } from "@/core/user/find-me";
import { getActor } from "@/lib/core-adapter";
import prisma, { getPrisma } from "@/lib/prisma";

const VALID_ROLES = ["user", "admin", "moderator"] as const;

export async function updateUserRole(userId: number, role: string) {
  const actor = await getActor();

  if (!actor) {
    throw new Error("認証が必要です");
  }

  const me = await findMe(getPrisma(), actor);
  if (!me?.isAdmin) {
    throw new Error("管理者権限が必要です");
  }

  if (!VALID_ROLES.includes(role as (typeof VALID_ROLES)[number])) {
    throw new Error("不正なロールです");
  }

  await prisma.public_users.update({
    where: {
      id: userId,
    },
    data: {
      role: role,
    },
  });

  revalidatePath("/admin/users");
}

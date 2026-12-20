import { STORAGE_PATH } from "@/lib/const";
import UserManagement from "./UserManagement";
import { redirect } from "next/navigation";
import { listUsers } from "@/core/admin/list-users";
import { getActor } from "@/lib/core-adapter";
import { getPrisma } from "@/lib/prisma";

export default async function UsersAdmin() {
  // layout/middleware に加え、データ取得に最も近いここでも認可する (多層防御)。
  // 管理者かどうかは core が確かめ、管理者でなければ読まずにエラーを返す
  const actor = await getActor();
  if (!actor) {
    redirect("/signin");
  }
  const result = await listUsers(getPrisma(), actor);
  if (!result.ok) {
    redirect("/");
  }

  const users = result.value;

  return (
    <div>
      <h1 className="text-2xl font-bold text-gray-900 mb-8">ユーザー管理</h1>
      
      <div className="mb-4">
        <p className="text-sm text-gray-600">
          総ユーザー数: {users.length}人
        </p>
      </div>

      <div className="bg-white shadow overflow-hidden sm:rounded-md">
        <ul className="divide-y divide-gray-200">
          {users.map((user) => (
            <UserManagement
              key={user.id}
              user={{
                id: user.id,
                name: user.name,
                aliasId: user.aliasId,
                image: user.imagePath ? STORAGE_PATH.USER_PROFILE + user.imagePath : null,
                role: user.role,
                createdAt: user.createdAt,
                postCount: user.postCount,
                likeCount: user.likeCount,
                petCount: user.petCount,
              }}
            />
          ))}
        </ul>
      </div>

      {users.length === 0 && (
        <div className="text-center py-12">
          <p className="text-gray-500">ユーザーが見つかりません</p>
        </div>
      )}
    </div>
  );
}
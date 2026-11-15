import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/session";
import { listUsers, type AppUser } from "@/lib/users";
import { AdminUsersView } from "./AdminUsersView";

export const revalidate = 0;

export default async function AdminPage() {
  const me = await getCurrentUser();
  if (!me?.isAdmin) redirect("/");

  let users: AppUser[] = [];
  let loadError: string | null = null;
  try {
    users = await listUsers();
  } catch (e) {
    loadError = e instanceof Error ? e.message : String(e);
  }

  return <AdminUsersView adminName={me.username} users={users} loadError={loadError} />;
}

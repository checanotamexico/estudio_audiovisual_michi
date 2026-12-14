import { redirect } from "next/navigation";
import { ADMIN_HOME_PATH } from "@/lib/auth/routes";
import { requireAdminSession } from "@/lib/auth/server";

export const dynamic = "force-dynamic";

export default async function DashboardRedirectPage() {
  await requireAdminSession({ nextPath: ADMIN_HOME_PATH });
  redirect(ADMIN_HOME_PATH);
}

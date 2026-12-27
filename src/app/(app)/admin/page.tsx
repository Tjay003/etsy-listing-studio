import { Suspense } from "react";
import { redirect } from "next/navigation";
import { requireAppSession } from "@/lib/app-session";
import {
  createServiceRoleClient,
  isPlatformAdminEmail,
} from "@/lib/admin-auth";
import {
  ADMIN_PAGE_SIZE,
  getAdminSummary,
  listAdminWorkspaces,
} from "@/services/admin-credits-service";
import { RouteLoadingSkeleton } from "../_components/route-loading-skeleton";
import AdminDashboardClient from "./admin-dashboard-client";

export const dynamic = "force-dynamic";

export default function AdminPage() {
  return (
    <Suspense fallback={<RouteLoadingSkeleton route="/admin" />}>
      <AdminContent />
    </Suspense>
  );
}

async function AdminContent() {
  const { user } = await requireAppSession();
  if (!isPlatformAdminEmail(user.email)) {
    redirect("/catalog");
  }

  const serviceDb = createServiceRoleClient();
  const [summary, { rows, total }] = await Promise.all([
    getAdminSummary(serviceDb),
    listAdminWorkspaces(serviceDb),
  ]);

  return (
    <AdminDashboardClient
      adminEmail={user.email}
      initialSummary={summary}
      initialWorkspaces={rows}
      initialTotal={total}
      pageSize={ADMIN_PAGE_SIZE}
    />
  );
}

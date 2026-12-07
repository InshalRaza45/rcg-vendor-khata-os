import { requireSessionUser } from "@/lib/auth/server";
import { getRepository } from "@/lib/db";
import { daysAgoDatePK, todayDatePK } from "@/lib/format";
import { DashboardClient } from "@/components/dashboard/dashboard-client";

export default async function DashboardPage() {
  const user = await requireSessionUser();
  const repo = getRepository();
  const from = daysAgoDatePK(180);
  const to = todayDatePK();

  const [stats, organization, categories, vendorsRes] = await Promise.all([
    repo.getDashboardStats(user.organizationId, from, to),
    repo.getOrganization(user.organizationId),
    repo.listCategories(user.organizationId, false),
    repo.listVendors(user.organizationId, { page: 1, pageSize: 200 }),
  ]);

  return (
    <DashboardClient
      initialStats={stats}
      organization={organization}
      categories={categories}
      vendors={vendorsRes.items}
    />
  );
}

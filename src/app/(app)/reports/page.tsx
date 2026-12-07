import { requireSessionUser } from "@/lib/auth/server";
import { getRepository } from "@/lib/db";
import { ReportsClient } from "@/components/reports/reports-client";

export default async function ReportsPage(context: {
  searchParams: Promise<{ tab?: string }>;
}) {
  const user = await requireSessionUser();
  const sp = await context.searchParams;
  const repo = getRepository();

  const [organization, vendorsRes, agingRows, stats] = await Promise.all([
    repo.getOrganization(user.organizationId),
    repo.listVendors(user.organizationId, { page: 1, pageSize: 200 }),
    repo.getAgingReport(user.organizationId),
    repo.getDashboardStats(user.organizationId),
  ]);

  return (
    <ReportsClient
      user={user}
      organization={organization}
      initialVendors={vendorsRes.items}
      initialAging={agingRows}
      initialStats={stats}
      initialTab={sp.tab}
    />
  );
}

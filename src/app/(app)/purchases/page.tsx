import { requireSessionUser } from "@/lib/auth/server";
import { getRepository } from "@/lib/db";
import { PurchasesRegisterClient } from "@/components/purchases/purchases-register-client";

export default async function PurchasesPage(context: {
  searchParams: Promise<{ billId?: string }>;
}) {
  const user = await requireSessionUser();
  const sp = await context.searchParams;
  const repo = getRepository();
  const [billsRes, vendorsRes, categories, organization] = await Promise.all([
    repo.listBills(user.organizationId, { page: 1, pageSize: 25 }),
    repo.listVendors(user.organizationId, { page: 1, pageSize: 200 }),
    repo.listCategories(user.organizationId, false),
    repo.getOrganization(user.organizationId),
  ]);

  return (
    <PurchasesRegisterClient
      key={sp.billId || "list"}
      initialBills={billsRes.items}
      initialTotal={billsRes.total}
      vendors={vendorsRes.items}
      categories={categories}
      organization={organization}
      initialInspectBillId={sp.billId || null}
    />
  );
}

import { requireSessionUser } from "@/lib/auth/server";
import { getRepository } from "@/lib/db";
import { POClient } from "@/components/purchase-orders/po-client";

export default async function PurchaseOrdersPage() {
  const user = await requireSessionUser();
  const repo = getRepository();
  const [pos, vendorsRes, categories] = await Promise.all([
    repo.listPurchaseOrders(user.organizationId),
    repo.listVendors(user.organizationId, { page: 1, pageSize: 200 }),
    repo.listCategories(user.organizationId, false),
  ]);

  return (
    <POClient
      initialPOs={pos}
      vendors={vendorsRes.items}
      categories={categories}
    />
  );
}

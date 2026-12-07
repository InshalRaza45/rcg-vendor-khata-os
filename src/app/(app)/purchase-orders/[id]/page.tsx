import { notFound } from "next/navigation";
import { requireSessionUser } from "@/lib/auth/server";
import { getRepository } from "@/lib/db";
import { PODetailClient } from "@/components/purchase-orders/po-detail-client";

export default async function PurchaseOrderDetailPage(context: {
  params: Promise<{ id: string }>;
}) {
  const user = await requireSessionUser();
  const { id } = await context.params;
  const repo = getRepository();

  const [po, categories] = await Promise.all([
    repo.getPurchaseOrderDetail(user.organizationId, id),
    repo.listCategories(user.organizationId, false),
  ]);

  if (!po) {
    notFound();
  }

  return <PODetailClient initialPO={po} categories={categories} user={user} />;
}

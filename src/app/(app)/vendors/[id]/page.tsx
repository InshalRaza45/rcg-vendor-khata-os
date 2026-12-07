import { notFound } from "next/navigation";
import { requireSessionUser } from "@/lib/auth/server";
import { getRepository } from "@/lib/db";
import { VendorProfileClient } from "@/components/vendors/vendor-profile-client";

export default async function VendorProfilePage(context: {
  params: Promise<{ id: string }>;
}) {
  const user = await requireSessionUser();
  const { id } = await context.params;
  const repo = getRepository();

  const [vendor, openingBalance, ledger, billsRes, paymentsRes, documents, organization, categories, allVendorsRes] =
    await Promise.all([
      repo.getVendorSummary(user.organizationId, id),
      repo.getVendorOpeningBalance(user.organizationId, id),
      repo.getVendorLedger(user.organizationId, id),
      repo.listBills(user.organizationId, { vendorId: id, page: 1, pageSize: 100 }),
      repo.listPayments(user.organizationId, { vendorId: id, page: 1, pageSize: 100 }),
      repo.listVendorDocuments(user.organizationId, id),
      repo.getOrganization(user.organizationId),
      repo.listCategories(user.organizationId, false),
      repo.listVendors(user.organizationId, { page: 1, pageSize: 200 }),
    ]);

  if (!vendor) {
    notFound();
  }

  return (
    <VendorProfileClient
      user={user}
      organization={organization}
      categories={categories}
      allVendors={allVendorsRes.items}
      initialVendor={vendor}
      initialOpeningBalance={openingBalance}
      initialLedger={ledger}
      initialBills={billsRes.items}
      initialPayments={paymentsRes.items}
      initialDocuments={documents}
    />
  );
}

import { requireSessionUser } from "@/lib/auth/server";
import { getRepository } from "@/lib/db";
import { VendorsListClient } from "@/components/vendors/vendors-list-client";

export default async function VendorsPage() {
  const user = await requireSessionUser();
  const repo = getRepository();
  const [vendorsRes, categories, organization] = await Promise.all([
    repo.listVendors(user.organizationId, { page: 1, pageSize: 25 }),
    repo.listCategories(user.organizationId, false),
    repo.getOrganization(user.organizationId),
  ]);

  return (
    <VendorsListClient
      initialVendors={vendorsRes.items}
      initialTotal={vendorsRes.total}
      categories={categories}
      organization={organization}
    />
  );
}

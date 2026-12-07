import { requireSessionUser } from "@/lib/auth/server";
import { getRepository } from "@/lib/db";
import { PaymentsRegisterClient } from "@/components/payments/payments-register-client";

export default async function PaymentsPage(context: {
  searchParams: Promise<{ paymentId?: string }>;
}) {
  const user = await requireSessionUser();
  const sp = await context.searchParams;
  const repo = getRepository();
  const [paymentsRes, vendorsRes, organization] = await Promise.all([
    repo.listPayments(user.organizationId, { page: 1, pageSize: 25 }),
    repo.listVendors(user.organizationId, { page: 1, pageSize: 200 }),
    repo.getOrganization(user.organizationId),
  ]);

  return (
    <PaymentsRegisterClient
      key={sp.paymentId || "list"}
      initialPayments={paymentsRes.items}
      initialTotal={paymentsRes.total}
      vendors={vendorsRes.items}
      organization={organization}
      initialInspectPaymentId={sp.paymentId || null}
    />
  );
}

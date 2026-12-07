import { NextResponse } from "next/server";
import { handleApiError, requireSessionUser } from "@/lib/auth/server";
import { getRepository } from "@/lib/db";

export async function GET(req: Request) {
  try {
    const user = await requireSessionUser();
    const { searchParams } = new URL(req.url);
    const q = (searchParams.get("q") || "").trim();
    if (q.length < 2) {
      return NextResponse.json({ vendors: [], bills: [], payments: [] });
    }
    const repo = getRepository();
    const [vendorsRes, billsRes, paymentsRes] = await Promise.all([
      repo.listVendors(user.organizationId, { search: q, page: 1, pageSize: 5 }),
      repo.listBills(user.organizationId, { search: q, page: 1, pageSize: 5 }),
      repo.listPayments(user.organizationId, { search: q, page: 1, pageSize: 5 }),
    ]);

    return NextResponse.json({
      vendors: vendorsRes.items,
      bills: billsRes.items,
      payments: paymentsRes.items,
    });
  } catch (err) {
    return handleApiError(err);
  }
}

import { NextResponse } from "next/server";
import { handleApiError, requireSessionUser } from "@/lib/auth/server";
import { getRepository } from "@/lib/db";

export async function GET(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const user = await requireSessionUser();
    const { id } = await context.params;
    const { searchParams } = new URL(req.url);
    const dateFrom = searchParams.get("dateFrom") || undefined;
    const dateTo = searchParams.get("dateTo") || undefined;

    const repo = getRepository();
    const vendor = await repo.getVendorSummary(user.organizationId, id);
    if (!vendor) {
      return NextResponse.json({ error: "Vendor not found" }, { status: 404 });
    }
    const ledger = await repo.getVendorLedger(user.organizationId, id, dateFrom, dateTo);
    return NextResponse.json({ vendor, ...ledger });
  } catch (err) {
    return handleApiError(err);
  }
}

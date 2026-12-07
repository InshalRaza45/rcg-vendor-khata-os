import { NextResponse } from "next/server";
import { handleApiError, requireSessionUser } from "@/lib/auth/server";
import { getRepository } from "@/lib/db";
import { vendorUpdateSchema } from "@/lib/validation/schemas";

export async function GET(
  _req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const user = await requireSessionUser();
    const { id } = await context.params;
    const repo = getRepository();
    const vendor = await repo.getVendorSummary(user.organizationId, id);
    if (!vendor) {
      return NextResponse.json({ error: "Vendor not found" }, { status: 404 });
    }
    const openingBalance = await repo.getVendorOpeningBalance(user.organizationId, id);
    const documents = await repo.listVendorDocuments(user.organizationId, id);
    return NextResponse.json({ vendor, openingBalance, documents });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const user = await requireSessionUser();
    const { id } = await context.params;
    const body = await req.json();
    const parsed = vendorUpdateSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid vendor update" },
        { status: 400 }
      );
    }

    const repo = getRepository();
    const vendor = await repo.updateVendor(user, id, parsed.data);
    return NextResponse.json({ vendor });
  } catch (err) {
    return handleApiError(err);
  }
}

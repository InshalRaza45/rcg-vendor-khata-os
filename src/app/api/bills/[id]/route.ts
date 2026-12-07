import { NextResponse } from "next/server";
import { toPaisa } from "@/lib/accounting/math";
import { handleApiError, requireSessionUser } from "@/lib/auth/server";
import { getRepository } from "@/lib/db";
import { purchaseBillUpdateSchema } from "@/lib/validation/schemas";

export async function GET(
  _req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const user = await requireSessionUser();
    const { id } = await context.params;
    const repo = getRepository();
    const bill = await repo.getBill(user.organizationId, id);
    if (!bill) {
      return NextResponse.json({ error: "Purchase bill not found" }, { status: 404 });
    }
    return NextResponse.json({ bill });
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
    const parsed = purchaseBillUpdateSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid purchase bill update payload" },
        { status: 400 }
      );
    }

    const repo = getRepository();
    const org = await repo.getOrganization(user.organizationId);
    if (org.preferences.requireVendorBillNumber && !parsed.data.vendorBillNumber?.trim()) {
      return NextResponse.json(
        { error: "Vendor Bill Number is required by organization settings" },
        { status: 400 }
      );
    }

    const bill = await repo.updatePurchaseBill(user, id, {
      vendorBillNumber: parsed.data.vendorBillNumber,
      billDate: parsed.data.billDate,
      receivedDate: parsed.data.receivedDate || null,
      mode: parsed.data.mode,
      totalPaisa:
        parsed.data.mode === "simple" && parsed.data.totalAmount
          ? toPaisa(parsed.data.totalAmount)
          : undefined,
      primaryCategoryId: parsed.data.primaryCategoryId || null,
      poId: parsed.data.poId || null,
      notes: parsed.data.notes,
      attachmentId: parsed.data.attachmentId,
      items: parsed.data.items?.map((it) => ({
        description: it.description,
        categoryId: it.categoryId,
        quantity: it.quantity,
        unit: it.unit,
        ratePaisa: toPaisa(it.rate),
        poItemId: it.poItemId || null,
      })),
      reason: parsed.data.reason,
    });

    return NextResponse.json({ bill });
  } catch (err) {
    return handleApiError(err);
  }
}

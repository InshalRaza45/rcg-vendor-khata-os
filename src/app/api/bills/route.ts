import { NextResponse } from "next/server";
import { toPaisa } from "@/lib/accounting/math";
import { handleApiError, requireSessionUser } from "@/lib/auth/server";
import { getRepository } from "@/lib/db";
import { purchaseBillCreateSchema } from "@/lib/validation/schemas";

export async function GET(req: Request) {
  try {
    const user = await requireSessionUser();
    const { searchParams } = new URL(req.url);
    const repo = getRepository();
    const result = await repo.listBills(user.organizationId, {
      vendorId: searchParams.get("vendorId") ?? undefined,
      categoryId: searchParams.get("categoryId") ?? undefined,
      status: (searchParams.get("status") as "posted" | "voided" | "all") ?? "all",
      paymentStatus:
        (searchParams.get("paymentStatus") as "unpaid" | "partial" | "paid" | "all") ?? "all",
      dateFrom: searchParams.get("dateFrom") ?? undefined,
      dateTo: searchParams.get("dateTo") ?? undefined,
      search: searchParams.get("search") ?? undefined,
      page: Number(searchParams.get("page") || "1"),
      pageSize: Number(searchParams.get("pageSize") || "25"),
    });
    return NextResponse.json(result);
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: Request) {
  try {
    const user = await requireSessionUser();
    const body = await req.json();
    const parsed = purchaseBillCreateSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid purchase bill payload" },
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

    const bill = await repo.createPurchaseBill(user, {
      vendorId: parsed.data.vendorId,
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
      attachmentId: parsed.data.attachmentId || null,
      items: parsed.data.items?.map((it) => ({
        description: it.description,
        categoryId: it.categoryId,
        quantity: it.quantity,
        unit: it.unit,
        ratePaisa: toPaisa(it.rate),
        poItemId: it.poItemId || null,
      })),
    });

    return NextResponse.json({ bill }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}

import { NextResponse } from "next/server";
import { toPaisa } from "@/lib/accounting/math";
import { handleApiError, requireSessionUser } from "@/lib/auth/server";
import { getRepository } from "@/lib/db";
import { paymentCreateSchema } from "@/lib/validation/schemas";

export async function GET(req: Request) {
  try {
    const user = await requireSessionUser();
    const { searchParams } = new URL(req.url);
    const repo = getRepository();
    const result = await repo.listPayments(user.organizationId, {
      vendorId: searchParams.get("vendorId") ?? undefined,
      method: (searchParams.get("method") as "Cash" | "Bank Transfer" | "Cheque" | "Online/Other" | "all") ?? "all",
      status: (searchParams.get("status") as "posted" | "voided" | "all") ?? "all",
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
    const parsed = paymentCreateSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid payment payload" },
        { status: 400 }
      );
    }

    const repo = getRepository();
    const payment = await repo.createPayment(user, {
      vendorId: parsed.data.vendorId,
      paymentDate: parsed.data.paymentDate,
      amountPaisa: toPaisa(parsed.data.amount),
      method: parsed.data.method,
      reference: parsed.data.reference,
      notes: parsed.data.notes,
      attachmentId: parsed.data.attachmentId || null,
      allocations: parsed.data.allocations.map((a) => ({
        purchaseBillId: a.purchaseBillId,
        allocatedPaisa: toPaisa(a.allocatedAmount),
      })),
    });

    return NextResponse.json({ payment }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}

import { NextResponse } from "next/server";
import { toPaisa } from "@/lib/accounting/math";
import { handleApiError, requireSessionUser } from "@/lib/auth/server";
import { getRepository } from "@/lib/db";
import { openingBalanceUpsertSchema } from "@/lib/validation/schemas";

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const user = await requireSessionUser();
    const { id } = await context.params;
    const body = await req.json();
    const parsed = openingBalanceUpsertSchema.safeParse({ ...body, vendorId: id });
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid opening balance payload" },
        { status: 400 }
      );
    }

    const repo = getRepository();
    const openingBalance = await repo.upsertOpeningBalance(user, {
      vendorId: id,
      amountPaisa: toPaisa(parsed.data.amount),
      balanceType: parsed.data.balanceType,
      effectiveDate: parsed.data.effectiveDate,
      note: parsed.data.note,
      reason: parsed.data.reason,
    });
    return NextResponse.json({ openingBalance });
  } catch (err) {
    return handleApiError(err);
  }
}

import { NextResponse } from "next/server";
import { handleApiError, requireSessionUser } from "@/lib/auth/server";
import { getRepository } from "@/lib/db";
import { purchaseOrderReceiveSchema } from "@/lib/validation/schemas";

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const user = await requireSessionUser();
    const { id } = await context.params;
    const body = await req.json();
    const parsed = purchaseOrderReceiveSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid goods receipt payload" },
        { status: 400 }
      );
    }

    const repo = getRepository();
    const result = await repo.receivePurchaseOrderGoods(user, id, {
      receivedDate: parsed.data.receivedDate,
      reference: parsed.data.reference,
      notes: parsed.data.notes,
      overReceiptApproved: parsed.data.overReceiptApproved,
      overReceiptReason: parsed.data.overReceiptReason,
      items: parsed.data.items,
    });

    return NextResponse.json(result, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}

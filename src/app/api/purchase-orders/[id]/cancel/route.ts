import { NextResponse } from "next/server";
import { handleApiError, requireSessionUser } from "@/lib/auth/server";
import { getRepository } from "@/lib/db";
import { purchaseOrderCancelSchema } from "@/lib/validation/schemas";

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const user = await requireSessionUser();
    const { id } = await context.params;
    const body = await req.json();
    const parsed = purchaseOrderCancelSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Cancellation reason is required" },
        { status: 400 }
      );
    }

    const repo = getRepository();
    const purchaseOrder = await repo.cancelPurchaseOrder(user, id, parsed.data.reason);
    return NextResponse.json({ purchaseOrder });
  } catch (err) {
    return handleApiError(err);
  }
}

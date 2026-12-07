import { NextResponse } from "next/server";
import { toPaisa } from "@/lib/accounting/math";
import { handleApiError, requireSessionUser } from "@/lib/auth/server";
import { getRepository } from "@/lib/db";
import { purchaseOrderUpdateSchema } from "@/lib/validation/schemas";

export async function GET(
  _req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const user = await requireSessionUser();
    const { id } = await context.params;
    const repo = getRepository();
    const purchaseOrder = await repo.getPurchaseOrderDetail(user.organizationId, id);
    if (!purchaseOrder) {
      return NextResponse.json({ error: "Purchase Order not found" }, { status: 404 });
    }
    return NextResponse.json({ purchaseOrder });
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
    const parsed = purchaseOrderUpdateSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid PO update payload" },
        { status: 400 }
      );
    }

    const repo = getRepository();
    const purchaseOrder = await repo.updatePurchaseOrder(user, id, {
      orderDate: parsed.data.orderDate,
      expectedDate: parsed.data.expectedDate || null,
      notes: parsed.data.notes,
      reason: parsed.data.reason,
      items: parsed.data.items.map((it) => ({
        id: it.id,
        description: it.description,
        categoryId: it.categoryId || null,
        orderedQty: it.orderedQty,
        unit: it.unit,
        estimatedRatePaisa: toPaisa(it.estimatedRate),
      })),
    });

    return NextResponse.json({ purchaseOrder });
  } catch (err) {
    return handleApiError(err);
  }
}

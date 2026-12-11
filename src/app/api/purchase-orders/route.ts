import { NextResponse } from "next/server";
import { toPaisa } from "@/lib/accounting/math";
import { handleApiError, requireSessionUser } from "@/lib/auth/server";
import { getRepository } from "@/lib/db";
import { purchaseOrderCreateSchema } from "@/lib/validation/schemas";

import type { POStatus } from "@/types/domain";

export async function GET(req: Request) {
  try {
    const user = await requireSessionUser();
    const { searchParams } = new URL(req.url);
    const vendorId = searchParams.get("vendorId") || undefined;
    const status = (searchParams.get("status") as POStatus | "all" | null) || undefined;
    const search = searchParams.get("search") || undefined;
    const repo = getRepository();
    const purchaseOrders = await repo.listPurchaseOrders(user.organizationId, {
      vendorId,
      status,
      search,
    });
    return NextResponse.json({ purchaseOrders });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: Request) {
  try {
    const user = await requireSessionUser();
    const body = await req.json();
    const parsed = purchaseOrderCreateSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid PO payload" },
        { status: 400 }
      );
    }

    const repo = getRepository();
    const po = await repo.createPurchaseOrder(user, {
      vendorId: parsed.data.vendorId,
      poNumber: parsed.data.poNumber,
      orderDate: parsed.data.orderDate,
      expectedDate: parsed.data.expectedDate || null,
      notes: parsed.data.notes,
      items: parsed.data.items.map((it) => ({
        description: it.description,
        categoryId: it.categoryId || null,
        orderedQty: it.orderedQty,
        unit: it.unit,
        estimatedRatePaisa: toPaisa(it.estimatedRate),
      })),
    });

    return NextResponse.json({ purchaseOrder: po }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}

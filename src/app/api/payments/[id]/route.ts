import { NextResponse } from "next/server";
import { toPaisa } from "@/lib/accounting/math";
import { handleApiError, requireSessionUser } from "@/lib/auth/server";
import { getRepository } from "@/lib/db";
import { paymentAllocationUpdateSchema } from "@/lib/validation/schemas";

export async function GET(
  _req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const user = await requireSessionUser();
    const { id } = await context.params;
    const repo = getRepository();
    const payment = await repo.getPayment(user.organizationId, id);
    if (!payment) {
      return NextResponse.json({ error: "Payment not found" }, { status: 404 });
    }
    return NextResponse.json({ payment });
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
    const parsed = paymentAllocationUpdateSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid allocation update payload" },
        { status: 400 }
      );
    }

    const repo = getRepository();
    const payment = await repo.updatePaymentAllocations(user, id, {
      reason: parsed.data.reason,
      allocations: parsed.data.allocations.map((a) => ({
        purchaseBillId: a.purchaseBillId,
        allocatedPaisa: toPaisa(a.allocatedAmount),
      })),
    });
    return NextResponse.json({ payment });
  } catch (err) {
    return handleApiError(err);
  }
}

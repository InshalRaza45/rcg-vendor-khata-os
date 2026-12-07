import { NextResponse } from "next/server";
import { handleApiError, requireSessionUser } from "@/lib/auth/server";
import { getRepository } from "@/lib/db";

export async function GET(
  _req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const user = await requireSessionUser();
    const { id } = await context.params;
    const repo = getRepository();
    const bills = await repo.getUnpaidBillsForVendor(user.organizationId, id);
    return NextResponse.json({ bills });
  } catch (err) {
    return handleApiError(err);
  }
}

import { NextResponse } from "next/server";
import { handleApiError, requireSessionUser } from "@/lib/auth/server";
import { getRepository } from "@/lib/db";

export async function GET(req: Request) {
  try {
    const user = await requireSessionUser();
    const { searchParams } = new URL(req.url);
    const dateFrom = searchParams.get("dateFrom") || undefined;
    const dateTo = searchParams.get("dateTo") || undefined;
    const repo = getRepository();
    const stats = await repo.getDashboardStats(user.organizationId, dateFrom, dateTo);
    return NextResponse.json({ stats });
  } catch (err) {
    return handleApiError(err);
  }
}

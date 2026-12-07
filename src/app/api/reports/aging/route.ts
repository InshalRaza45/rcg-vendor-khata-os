import { NextResponse } from "next/server";
import { handleApiError, requireSessionUser } from "@/lib/auth/server";
import { getRepository } from "@/lib/db";

export async function GET(req: Request) {
  try {
    const user = await requireSessionUser();
    const { searchParams } = new URL(req.url);
    const asOfDate = searchParams.get("asOfDate") || undefined;
    const repo = getRepository();
    const rows = await repo.getAgingReport(user.organizationId, asOfDate);
    return NextResponse.json({ rows });
  } catch (err) {
    return handleApiError(err);
  }
}

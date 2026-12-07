import { NextResponse } from "next/server";
import { handleApiError, requireSessionUser } from "@/lib/auth/server";
import { assertAdmin } from "@/lib/auth/session";
import { getRepository } from "@/lib/db";

export async function GET(req: Request) {
  try {
    const user = await requireSessionUser();
    assertAdmin(user);
    const { searchParams } = new URL(req.url);
    const repo = getRepository();
    const result = await repo.listAuditLogs(user.organizationId, {
      action: searchParams.get("action") ?? undefined,
      entityType: searchParams.get("entityType") ?? undefined,
      actorId: searchParams.get("actorId") ?? undefined,
      dateFrom: searchParams.get("dateFrom") ?? undefined,
      dateTo: searchParams.get("dateTo") ?? undefined,
      search: searchParams.get("search") ?? undefined,
      page: Number(searchParams.get("page") || "1"),
      pageSize: Number(searchParams.get("pageSize") || "40"),
    });
    return NextResponse.json(result);
  } catch (err) {
    return handleApiError(err);
  }
}

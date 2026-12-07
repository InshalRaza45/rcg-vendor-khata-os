import { NextResponse } from "next/server";
import { handleApiError, requireSessionUser } from "@/lib/auth/server";
import { assertAdmin } from "@/lib/auth/session";
import { getRepository } from "@/lib/db";

export async function GET() {
  try {
    const user = await requireSessionUser();
    assertAdmin(user);
    const repo = getRepository();
    const backups = await repo.listBackups(user.organizationId);
    return NextResponse.json({ backups });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: Request) {
  try {
    const user = await requireSessionUser();
    assertAdmin(user);
    const body = await req.json().catch(() => ({}));
    const note = typeof body?.note === "string" ? body.note : undefined;
    const repo = getRepository();
    const backup = await repo.createBackup(user, note);
    return NextResponse.json({ backup }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}

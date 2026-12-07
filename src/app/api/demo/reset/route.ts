import { NextResponse } from "next/server";
import { handleApiError, requireSessionUser } from "@/lib/auth/server";
import { assertAdmin } from "@/lib/auth/session";
import { getRepository, isDemoMode } from "@/lib/db";

export async function POST() {
  try {
    const user = await requireSessionUser();
    assertAdmin(user);
    if (!isDemoMode()) {
      return NextResponse.json(
        { error: "Reset Demo Data is only available in DEMO mode" },
        { status: 403 }
      );
    }
    const repo = getRepository();
    await repo.resetDemoData(user);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleApiError(err);
  }
}

import { NextResponse } from "next/server";
import { handleApiError, requireSessionUser } from "@/lib/auth/server";
import { assertAdmin } from "@/lib/auth/session";
import { getRepository } from "@/lib/db";
import { restoreConfirmationSchema } from "@/lib/validation/schemas";

export async function POST(req: Request) {
  try {
    const user = await requireSessionUser();
    assertAdmin(user);
    const body = await req.json();
    const parsed = restoreConfirmationSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid restore confirmation" },
        { status: 400 }
      );
    }

    const repo = getRepository();
    const restored = await repo.restoreBackup(user, parsed.data.backupId, parsed.data.reason);
    return NextResponse.json({ restored });
  } catch (err) {
    return handleApiError(err);
  }
}

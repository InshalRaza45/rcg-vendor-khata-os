import { NextResponse } from "next/server";
import { handleApiError, requireSessionUser } from "@/lib/auth/server";
import { assertAdmin } from "@/lib/auth/session";
import { getRepository } from "@/lib/db";

export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const user = await requireSessionUser();
    assertAdmin(user);
    const { id } = await context.params;
    const body = await req.json();
    if (typeof body?.active !== "boolean") {
      return NextResponse.json({ error: "active boolean is required" }, { status: 400 });
    }
    const repo = getRepository();
    const category = await repo.toggleCategory(user, id, body.active);
    return NextResponse.json({ category });
  } catch (err) {
    return handleApiError(err);
  }
}

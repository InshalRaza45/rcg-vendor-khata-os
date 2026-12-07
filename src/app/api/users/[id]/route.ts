import { NextResponse } from "next/server";
import { handleApiError, requireSessionUser } from "@/lib/auth/server";
import { assertAdmin } from "@/lib/auth/session";
import { getRepository } from "@/lib/db";
import { userUpdateSchema } from "@/lib/validation/schemas";

export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const user = await requireSessionUser();
    assertAdmin(user);
    const { id } = await context.params;
    const body = await req.json();
    const parsed = userUpdateSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid user update payload" },
        { status: 400 }
      );
    }
    const repo = getRepository();
    const updated = await repo.updateUser(user, id, parsed.data);
    return NextResponse.json({ user: updated });
  } catch (err) {
    return handleApiError(err);
  }
}

import { NextResponse } from "next/server";
import { handleApiError, requireSessionUser } from "@/lib/auth/server";
import { assertAdmin } from "@/lib/auth/session";
import { getRepository } from "@/lib/db";
import { userCreateSchema } from "@/lib/validation/schemas";

export async function GET() {
  try {
    const user = await requireSessionUser();
    assertAdmin(user);
    const repo = getRepository();
    const users = await repo.listUsers(user.organizationId);
    return NextResponse.json({ users });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: Request) {
  try {
    const user = await requireSessionUser();
    assertAdmin(user);
    const body = await req.json();
    const parsed = userCreateSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid user payload" },
        { status: 400 }
      );
    }
    const repo = getRepository();
    const created = await repo.createUser(user, parsed.data);
    return NextResponse.json({ user: created }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}

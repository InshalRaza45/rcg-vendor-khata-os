import { NextResponse } from "next/server";
import { handleApiError, requireSessionUser } from "@/lib/auth/server";
import { assertAdmin } from "@/lib/auth/session";
import { getRepository } from "@/lib/db";
import { categoryCreateSchema } from "@/lib/validation/schemas";

export async function GET(req: Request) {
  try {
    const user = await requireSessionUser();
    const { searchParams } = new URL(req.url);
    const includeInactive = searchParams.get("includeInactive") === "true";
    const repo = getRepository();
    const categories = await repo.listCategories(user.organizationId, includeInactive);
    return NextResponse.json({ categories });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: Request) {
  try {
    const user = await requireSessionUser();
    assertAdmin(user);
    const body = await req.json();
    const parsed = categoryCreateSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid category name" },
        { status: 400 }
      );
    }
    const repo = getRepository();
    const category = await repo.createCategory(user, parsed.data.name);
    return NextResponse.json({ category }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}

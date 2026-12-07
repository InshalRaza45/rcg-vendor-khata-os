import { NextResponse } from "next/server";
import { handleApiError } from "@/lib/auth/server";
import { setSessionCookie } from "@/lib/auth/session";
import { getRepository } from "@/lib/db";
import { loginSchema } from "@/lib/validation/schemas";

export async function POST(req: Request) {
  try {
    const body = await req.json();
    const parsed = loginSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid credentials format" },
        { status: 400 }
      );
    }

    const repo = getRepository();
    const user = await repo.authenticateLocal(parsed.data.email, parsed.data.password);
    if (!user) {
      return NextResponse.json(
        { error: "Invalid email or password, or account is inactive" },
        { status: 401 }
      );
    }

    await setSessionCookie(user.id, user.organizationId);
    return NextResponse.json({ user });
  } catch (err) {
    return handleApiError(err);
  }
}

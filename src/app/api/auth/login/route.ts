import { NextResponse } from "next/server";
import { handleApiError } from "@/lib/auth/server";
import { hasConfiguredSessionSecret, setSessionCookie } from "@/lib/auth/session";
import { getRepository } from "@/lib/db";
import { loginSchema } from "@/lib/validation/schemas";

export async function POST(req: Request) {
  try {
    if (
      (process.env.VERCEL === "1" || Boolean(process.env.AWS_LAMBDA_FUNCTION_NAME)) &&
      !hasConfiguredSessionSecret()
    ) {
      return NextResponse.json(
        {
          error:
            "Server configuration error: APP_SESSION_SECRET environment variable must be set on Vercel so sessions validate across all serverless routes.",
        },
        { status: 500, headers: { "Cache-Control": "private, no-store" } }
      );
    }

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
    return NextResponse.json(
      { user },
      { headers: { "Cache-Control": "private, no-store" } }
    );
  } catch (err) {
    return handleApiError(err);
  }
}

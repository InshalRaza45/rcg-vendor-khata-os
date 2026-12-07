import { NextResponse } from "next/server";
import { handleApiError, requireSessionUser } from "@/lib/auth/server";
import { assertAdmin } from "@/lib/auth/session";
import { getRepository } from "@/lib/db";
import { organizationPreferencesSchema } from "@/lib/validation/schemas";

export async function GET() {
  try {
    const user = await requireSessionUser();
    const repo = getRepository();
    const organization = await repo.getOrganization(user.organizationId);
    return NextResponse.json({ organization });
  } catch (err) {
    return handleApiError(err);
  }
}

export async function PATCH(req: Request) {
  try {
    const user = await requireSessionUser();
    assertAdmin(user);
    const body = await req.json();
    const parsed = organizationPreferencesSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid settings payload" },
        { status: 400 }
      );
    }

    const [t1, t2, t3] = parsed.data.agingThresholds;
    if (!(t1 < t2 && t2 < t3)) {
      return NextResponse.json(
        { error: "Aging thresholds must be strictly increasing (e.g. 30, 60, 90)" },
        { status: 400 }
      );
    }

    const repo = getRepository();
    const organization = await repo.updateOrganizationPreferences(user, parsed.data);
    return NextResponse.json({ organization });
  } catch (err) {
    return handleApiError(err);
  }
}

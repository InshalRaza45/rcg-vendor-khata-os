import { NextResponse } from "next/server";
import { getCurrentSessionUser, handleApiError } from "@/lib/auth/server";
import { getDataMode, getRepository, isDemoMode } from "@/lib/db";

export async function GET() {
  try {
    const user = await getCurrentSessionUser();
    if (!user) {
      return NextResponse.json({ user: null, dataMode: getDataMode(), isDemoMode: isDemoMode() });
    }
    const repo = getRepository();
    const organization = await repo.getOrganization(user.organizationId);
    return NextResponse.json(
      {
        user,
        organization,
        dataMode: getDataMode(),
        isDemoMode: isDemoMode(),
      },
      { headers: { "Cache-Control": "private, no-store" } }
    );
  } catch (err) {
    return handleApiError(err);
  }
}

import { NextResponse } from "next/server";
import { handleApiError, requireSessionUser } from "@/lib/auth/server";
import { getRepository } from "@/lib/db";

export async function GET(req: Request) {
  try {
    const user = await requireSessionUser();
    const { searchParams } = new URL(req.url);
    const name = searchParams.get("name") || "";
    const phone = searchParams.get("phone");
    const excludeVendorId = searchParams.get("excludeVendorId") || undefined;

    const repo = getRepository();
    const matches = await repo.findPotentialDuplicateVendors(
      user.organizationId,
      name,
      phone,
      excludeVendorId
    );
    return NextResponse.json({ duplicates: matches });
  } catch (err) {
    return handleApiError(err);
  }
}

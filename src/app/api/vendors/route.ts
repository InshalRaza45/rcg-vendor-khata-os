import { NextResponse } from "next/server";
import { toPaisa } from "@/lib/accounting/math";
import { handleApiError, requireSessionUser } from "@/lib/auth/server";
import { getRepository } from "@/lib/db";
import { vendorCreateSchema } from "@/lib/validation/schemas";

export async function GET(req: Request) {
  try {
    const user = await requireSessionUser();
    const { searchParams } = new URL(req.url);
    const repo = getRepository();
    const result = await repo.listVendors(user.organizationId, {
      search: searchParams.get("search") ?? undefined,
      categoryId: searchParams.get("categoryId") ?? undefined,
      status: (searchParams.get("status") as "active" | "inactive" | "all") ?? "all",
      balanceFilter:
        (searchParams.get("balanceFilter") as "all" | "payable" | "advance" | "settled") ?? "all",
      page: Number(searchParams.get("page") || "1"),
      pageSize: Number(searchParams.get("pageSize") || "25"),
    });
    return NextResponse.json(result);
  } catch (err) {
    return handleApiError(err);
  }
}

export async function POST(req: Request) {
  try {
    const user = await requireSessionUser();
    const body = await req.json();
    const parsed = vendorCreateSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: parsed.error.issues[0]?.message || "Invalid vendor payload" },
        { status: 400 }
      );
    }

    const repo = getRepository();
    const org = await repo.getOrganization(user.organizationId);
    if (!org.preferences.allowMultipleCategoriesPerVendor && parsed.data.categoryIds.length > 1) {
      return NextResponse.json(
        { error: "Organization settings currently restrict vendors to one category" },
        { status: 400 }
      );
    }

    const vendor = await repo.createVendor(user, {
      name: parsed.data.name,
      phone: parsed.data.phone,
      company: parsed.data.company,
      address: parsed.data.address,
      notes: parsed.data.notes,
      status: parsed.data.status,
      categoryIds: parsed.data.categoryIds,
      openingBalance: parsed.data.openingBalance
        ? {
            amountPaisa: toPaisa(parsed.data.openingBalance.amount),
            balanceType: parsed.data.openingBalance.balanceType,
            effectiveDate: parsed.data.openingBalance.effectiveDate,
            note: parsed.data.openingBalance.note,
          }
        : null,
    });

    return NextResponse.json({ vendor }, { status: 201 });
  } catch (err) {
    return handleApiError(err);
  }
}

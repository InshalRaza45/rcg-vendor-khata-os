import { NextResponse } from "next/server";
import { handleApiError, requireSessionUser } from "@/lib/auth/server";
import { assertCanExport } from "@/lib/auth/session";
import { getRepository, isDemoMode } from "@/lib/db";
import { generatePurchaseBillPdf } from "@/lib/exports/pdf-export";

export async function GET(
  _req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const user = await requireSessionUser();
    assertCanExport(user);
    const { id } = await context.params;
    const repo = getRepository();
    const bill = await repo.getBill(user.organizationId, id);
    if (!bill) {
      return NextResponse.json({ error: "Purchase bill not found" }, { status: 404 });
    }

    const pdfBuf = await generatePurchaseBillPdf({
      bill,
      exportedBy: user.name,
      isDemo: bill.isDemo || isDemoMode(),
    });

    await repo.recordAuditEvent(
      user,
      "export",
      "purchase_bill_pdf",
      bill.id,
      null,
      { internalRef: bill.internalRef },
      "Downloaded printable purchase bill PDF"
    );

    return new NextResponse(new Uint8Array(pdfBuf), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="RCG-Bill-${bill.internalRef}.pdf"`,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (err) {
    return handleApiError(err);
  }
}

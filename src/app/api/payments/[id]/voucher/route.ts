import { NextResponse } from "next/server";
import { handleApiError, requireSessionUser } from "@/lib/auth/server";
import { getRepository, isDemoMode } from "@/lib/db";
import { generatePaymentVoucherPdf } from "@/lib/exports/pdf-export";

export async function GET(
  _req: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const user = await requireSessionUser();
    const { id } = await context.params;
    const repo = getRepository();
    const payment = await repo.getPayment(user.organizationId, id);
    if (!payment) {
      return NextResponse.json({ error: "Payment not found" }, { status: 404 });
    }
    const org = await repo.getOrganization(user.organizationId);
    const pdfBuf = await generatePaymentVoucherPdf({
      payment,
      headerNote: org.preferences.receiptHeaderNote,
      isDemo: payment.isDemo || isDemoMode(),
    });

    await repo.recordAuditEvent(
      user,
      "export",
      "payment_voucher_pdf",
      payment.id,
      null,
      { voucherNumber: payment.voucherNumber },
      "Downloaded printable payment voucher PDF"
    );

    return new NextResponse(new Uint8Array(pdfBuf), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `inline; filename="RCG-Voucher-${payment.voucherNumber}.pdf"`,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (err) {
    return handleApiError(err);
  }
}

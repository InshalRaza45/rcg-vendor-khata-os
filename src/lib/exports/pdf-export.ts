import PDFDocument from "pdfkit";
import {
  formatDatePK,
  formatDateTimePK,
  formatPKRAbs,
  formatVendorBalance,
} from "@/lib/format";
import type { AgingReportRow } from "@/lib/db/repository";
import type { LedgerEntry, Payment, PurchaseBill, VendorSummary } from "@/types/domain";

const PAGE_MARGIN = 36;
const CONTENT_WIDTH = 595.28 - PAGE_MARGIN * 2; // A4 width 595.28pt -> 523.28pt

function createPdfBuilder() {
  const doc = new PDFDocument({
    size: "A4",
    margin: PAGE_MARGIN,
    bufferPages: true,
  });

  const chunks: Buffer[] = [];
  const bufferPromise = new Promise<Buffer>((resolve, reject) => {
    doc.on("data", (chunk: Buffer) => chunks.push(chunk));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
  });

  function finalize(): Promise<Buffer> {
    const range = doc.bufferedPageRange();
    for (let i = 0; i < range.count; i++) {
      doc.switchToPage(i);
      const prevBottom = doc.page.margins.bottom;
      doc.page.margins.bottom = 0;
      doc
        .fontSize(7.5)
        .font("Helvetica")
        .fillColor("#64748B")
        .text(
          `RCG Purchasing & Vendor Khata OS | Currency: PKR | Timezone: Asia/Karachi | Page ${
            i + 1
          } of ${range.count}`,
          PAGE_MARGIN,
          doc.page.height - 24,
          { width: CONTENT_WIDTH, align: "center", lineBreak: false }
        );
      doc.page.margins.bottom = prevBottom;
    }
    doc.end();
    return bufferPromise;
  }

  return { doc, finalize };
}

function drawDocumentBanner(
  doc: PDFKit.PDFDocument,
  title: string,
  subtitle: string,
  metaLines: string[],
  isDemo: boolean
) {
  doc.rect(PAGE_MARGIN, PAGE_MARGIN, CONTENT_WIDTH, 44).fill("#0F172A");
  doc
    .fillColor("#FFFFFF")
    .font("Helvetica-Bold")
    .fontSize(14)
    .text("RCG PURCHASING & VENDOR KHATA OS", PAGE_MARGIN + 12, PAGE_MARGIN + 8, {
      width: CONTENT_WIDTH - 24,
    });
  doc
    .fillColor("#93C5FD")
    .font("Helvetica")
    .fontSize(9)
    .text(`${title}${isDemo ? "  [DEMO DATA]" : ""}`, PAGE_MARGIN + 12, PAGE_MARGIN + 26, {
      width: CONTENT_WIDTH - 24,
    });

  doc.y = PAGE_MARGIN + 52;
  doc.fillColor("#1E3A8A").font("Helvetica-Bold").fontSize(11).text(subtitle, PAGE_MARGIN, doc.y);
  doc.moveDown(0.25);

  doc.font("Helvetica").fontSize(8.5).fillColor("#334155");
  for (const line of metaLines) {
    doc.text(line, PAGE_MARGIN, doc.y, { width: CONTENT_WIDTH });
  }
  doc.moveDown(0.5);
}

function ensureSpace(
  doc: PDFKit.PDFDocument,
  neededHeight: number,
  onNewPage?: () => void
) {
  if (doc.y + neededHeight > doc.page.height - 46) {
    doc.addPage();
    doc.y = PAGE_MARGIN;
    onNewPage?.();
  }
}

export async function generateVendorStatementPdf(params: {
  vendor: VendorSummary;
  entries: LedgerEntry[];
  openingCarryForwardPaisa: number;
  closingBalancePaisa: number;
  debitLabel: string;
  creditLabel: string;
  dateFrom?: string;
  dateTo?: string;
  exportedBy: string;
  isDemo: boolean;
}): Promise<Buffer> {
  const { doc, finalize } = createPdfBuilder();

  drawDocumentBanner(
    doc,
    "Vendor Khata Statement",
    `${params.vendor.name}${params.vendor.company ? ` (${params.vendor.company})` : ""}`,
    [
      `Phone: ${params.vendor.phone || "—"} | Categories: ${
        params.vendor.categories.map((c) => c.name).join(", ") || "—"
      }`,
      `Period: ${params.dateFrom ? formatDatePK(params.dateFrom) : "Beginning"} to ${
        params.dateTo ? formatDatePK(params.dateTo) : "Present"
      }`,
      `Generated: ${formatDateTimePK(new Date().toISOString())} by ${params.exportedBy}`,
    ],
    params.isDemo
  );

  const openFmt = formatVendorBalance(params.openingCarryForwardPaisa);
  const closeFmt = formatVendorBalance(params.closingBalancePaisa);
  const totalDebit = params.entries.reduce((s, e) => s + e.debitPaisa, 0);
  const totalCredit = params.entries.reduce((s, e) => s + e.creditPaisa, 0);

  const boxTop = doc.y;
  doc.rect(PAGE_MARGIN, boxTop, CONTENT_WIDTH, 42).fillAndStroke("#F8FAFC", "#CBD5E1");
  doc.fillColor("#0F172A").font("Helvetica").fontSize(8.5);
  doc.text(`Prior Balance: ${openFmt.fullText}`, PAGE_MARGIN + 8, boxTop + 8, { width: 175 });
  doc.text(`Total ${params.debitLabel}: ${formatPKRAbs(totalDebit)}`, PAGE_MARGIN + 190, boxTop + 8, {
    width: 165,
  });
  doc.text(`Total ${params.creditLabel}: ${formatPKRAbs(totalCredit)}`, PAGE_MARGIN + 360, boxTop + 8, {
    width: 155,
  });
  doc
    .font("Helvetica-Bold")
    .text(`Closing Balance: ${closeFmt.fullText}`, PAGE_MARGIN + 8, boxTop + 24, {
      width: CONTENT_WIDTH - 16,
    });
  doc.font("Helvetica");
  doc.y = boxTop + 50;

  const colX = [36, 94, 156, 326, 398, 470];
  const colW = [54, 58, 166, 68, 68, 86];

  const drawHeader = () => {
    const y = doc.y;
    doc.rect(PAGE_MARGIN, y, CONTENT_WIDTH, 20).fill("#1E293B");
    doc.fillColor("#FFFFFF").fontSize(7.8).font("Helvetica-Bold");
    doc.text("Date", colX[0] + 4, y + 6, { width: colW[0] });
    doc.text("Ref", colX[1] + 2, y + 6, { width: colW[1] });
    doc.text("Description", colX[2] + 2, y + 6, { width: colW[2] });
    doc.text(params.debitLabel, colX[3], y + 6, { width: colW[3], align: "right" });
    doc.text(params.creditLabel, colX[4], y + 6, { width: colW[4], align: "right" });
    doc.text("Running Bal", colX[5], y + 6, { width: colW[5], align: "right" });
    doc.font("Helvetica").fillColor("#0F172A");
    doc.y = y + 22;
  };

  drawHeader();

  const renderLedgerRow = (row: {
    date: string;
    ref: string;
    desc: string;
    debit: string;
    credit: string;
    balance: string;
    isAdvance?: boolean;
    italic?: boolean;
  }) => {
    doc.font(row.italic ? "Helvetica-Oblique" : "Helvetica").fontSize(7.6);
    const descHeight = doc.heightOfString(row.desc, { width: colW[2] });
    const rowHeight = Math.max(18, descHeight + 8);
    ensureSpace(doc, rowHeight + 4, drawHeader);

    const y = doc.y;
    doc.fillColor(row.italic ? "#475569" : "#0F172A");
    doc.text(row.date, colX[0] + 4, y + 4, { width: colW[0] });
    doc.text(row.ref, colX[1] + 2, y + 4, { width: colW[1] });
    doc.text(row.desc, colX[2] + 2, y + 4, { width: colW[2] });
    doc.text(row.debit, colX[3], y + 4, { width: colW[3], align: "right" });
    doc.text(row.credit, colX[4], y + 4, { width: colW[4], align: "right" });
    doc
      .fillColor(row.isAdvance ? "#047857" : "#0F172A")
      .text(row.balance, colX[5], y + 4, { width: colW[5], align: "right" });

    doc
      .moveTo(PAGE_MARGIN, y + rowHeight)
      .lineTo(PAGE_MARGIN + CONTENT_WIDTH, y + rowHeight)
      .strokeColor("#E2E8F0")
      .lineWidth(0.5)
      .stroke();
    doc.y = y + rowHeight + 2;
  };

  if (params.dateFrom) {
    const cfFmt = formatVendorBalance(params.openingCarryForwardPaisa);
    renderLedgerRow({
      date: formatDatePK(params.dateFrom),
      ref: "CARRY-FWD",
      desc: "Balance brought forward prior to selected period",
      debit: "—",
      credit: "—",
      balance: cfFmt.shortLabel,
      isAdvance: cfFmt.direction === "advance",
      italic: true,
    });
  }

  if (params.entries.length === 0) {
    ensureSpace(doc, 28);
    doc
      .font("Helvetica-Oblique")
      .fontSize(9)
      .fillColor("#64748B")
      .text("No transactions found in the selected period.", PAGE_MARGIN, doc.y + 8);
  } else {
    for (const e of params.entries) {
      const bal = formatVendorBalance(e.runningBalancePaisa);
      renderLedgerRow({
        date: formatDatePK(e.entryDate),
        ref: e.referenceCode,
        desc: e.description,
        debit: e.debitPaisa > 0 ? formatPKRAbs(e.debitPaisa) : "—",
        credit: e.creditPaisa > 0 ? formatPKRAbs(e.creditPaisa) : "—",
        balance: bal.shortLabel,
        isAdvance: bal.direction === "advance",
      });
    }
  }

  return finalize();
}

export async function generatePurchaseBillPdf(params: {
  bill: PurchaseBill;
  exportedBy: string;
  isDemo: boolean;
}): Promise<Buffer> {
  const { doc, finalize } = createPdfBuilder();
  const { bill } = params;

  drawDocumentBanner(
    doc,
    `Purchase Bill — ${bill.internalRef}`,
    bill.vendorName || "Vendor",
    [
      `Bill Date: ${formatDatePK(bill.billDate)}${
        bill.receivedDate ? ` | Received Date: ${formatDatePK(bill.receivedDate)}` : ""
      } | Status: ${bill.status.toUpperCase()}`,
      `Vendor Bill #: ${bill.vendorBillNumber || "—"} | Mode: ${bill.mode.toUpperCase()}${
        bill.poNumber ? ` | PO: ${bill.poNumber}` : ""
      }`,
      `Entered By: ${bill.enteredByName || "—"} | Printed: ${formatDateTimePK(
        new Date().toISOString()
      )} by ${params.exportedBy}`,
    ],
    params.isDemo
  );

  // Financial Summary Box
  const sumY = doc.y;
  doc.rect(PAGE_MARGIN, sumY, CONTENT_WIDTH, 38).fillAndStroke("#EFF6FF", "#93C5FD");
  doc.fillColor("#1E3A8A").font("Helvetica-Bold").fontSize(10.5);
  doc.text(`Bill Total: ${formatPKRAbs(bill.totalPaisa)}`, PAGE_MARGIN + 10, sumY + 12, {
    width: 175,
  });
  doc.text(`Paid: ${formatPKRAbs(bill.allocatedPaisa)}`, PAGE_MARGIN + 195, sumY + 12, {
    width: 155,
  });
  doc.text(`Remaining: ${formatPKRAbs(bill.remainingPaisa)}`, PAGE_MARGIN + 360, sumY + 12, {
    width: 155,
    align: "right",
  });
  doc.y = sumY + 48;

  if (bill.mode === "itemized" && bill.items && bill.items.length > 0) {
    const colX = [36, 224, 304, 368, 412, 482];
    const colW = [184, 76, 60, 40, 66, 76];
    const drawItemsHeader = () => {
      const y = doc.y;
      doc.rect(PAGE_MARGIN, y, CONTENT_WIDTH, 20).fill("#1E293B");
      doc.fillColor("#FFFFFF").font("Helvetica-Bold").fontSize(8);
      doc.text("Item Description", colX[0] + 4, y + 6, { width: colW[0] });
      doc.text("Category", colX[1] + 2, y + 6, { width: colW[1] });
      doc.text("Qty", colX[2], y + 6, { width: colW[2], align: "right" });
      doc.text("Unit", colX[3] + 4, y + 6, { width: colW[3] });
      doc.text("Rate", colX[4], y + 6, { width: colW[4], align: "right" });
      doc.text("Line Total", colX[5], y + 6, { width: colW[5], align: "right" });
      doc.font("Helvetica").fillColor("#0F172A");
      doc.y = y + 22;
    };

    drawItemsHeader();

    for (const it of bill.items) {
      doc.font("Helvetica").fontSize(8);
      const descH = doc.heightOfString(it.description, { width: colW[0] });
      const rowH = Math.max(18, descH + 8);
      ensureSpace(doc, rowH + 4, drawItemsHeader);

      const y = doc.y;
      doc.fillColor("#0F172A");
      doc.text(it.description, colX[0] + 4, y + 4, { width: colW[0] });
      doc.text(it.categoryName || "—", colX[1] + 2, y + 4, { width: colW[1] });
      doc.text(Number(it.quantity).toLocaleString("en-PK", { maximumFractionDigits: 3 }), colX[2], y + 4, {
        width: colW[2],
        align: "right",
      });
      doc.text(it.unit, colX[3] + 4, y + 4, { width: colW[3] });
      doc.text(formatPKRAbs(it.ratePaisa), colX[4], y + 4, { width: colW[4], align: "right" });
      doc.font("Helvetica-Bold").text(formatPKRAbs(it.lineTotalPaisa), colX[5], y + 4, {
        width: colW[5],
        align: "right",
      });

      doc
        .moveTo(PAGE_MARGIN, y + rowH)
        .lineTo(PAGE_MARGIN + CONTENT_WIDTH, y + rowH)
        .strokeColor("#E2E8F0")
        .lineWidth(0.5)
        .stroke();
      doc.y = y + rowH + 2;
    }
  } else {
    doc
      .font("Helvetica")
      .fontSize(9.5)
      .fillColor("#0F172A")
      .text(
        `Simple Bill Entry — Primary Category: ${bill.primaryCategoryName || "—"} | Amount: ${formatPKRAbs(
          bill.totalPaisa
        )}`,
        PAGE_MARGIN,
        doc.y
      );
    doc.moveDown(0.6);
  }

  if (bill.notes) {
    ensureSpace(doc, 32);
    doc
      .moveDown(0.5)
      .font("Helvetica-Bold")
      .fontSize(8.5)
      .fillColor("#334155")
      .text("Notes: ", PAGE_MARGIN, doc.y, { continued: true })
      .font("Helvetica")
      .text(bill.notes, { width: CONTENT_WIDTH - 40 });
  }

  if (bill.status === "voided" && bill.voidReason) {
    ensureSpace(doc, 32);
    doc
      .moveDown(0.5)
      .font("Helvetica-Bold")
      .fontSize(8.5)
      .fillColor("#BE123C")
      .text(`VOIDED: ${bill.voidReason}`, PAGE_MARGIN, doc.y, { width: CONTENT_WIDTH });
  }

  return finalize();
}

export async function generatePaymentVoucherPdf(params: {
  payment: Payment;
  headerNote: string;
  isDemo: boolean;
}): Promise<Buffer> {
  const { doc, finalize } = createPdfBuilder();
  const { payment } = params;

  drawDocumentBanner(
    doc,
    `Payment Voucher — ${payment.voucherNumber}`,
    payment.vendorName || "Vendor",
    [
      params.headerNote,
      `Payment Date: ${formatDatePK(payment.paymentDate)} | Method: ${payment.method} | Status: ${payment.status.toUpperCase()}`,
      `Reference / Cheque #: ${payment.reference || "—"} | Entered By: ${payment.enteredByName || "—"}`,
    ],
    params.isDemo
  );

  if (payment.notes) {
    doc
      .font("Helvetica-Bold")
      .fontSize(8.5)
      .fillColor("#334155")
      .text("Notes: ", PAGE_MARGIN, doc.y, { continued: true })
      .font("Helvetica")
      .text(payment.notes, { width: CONTENT_WIDTH - 40 });
    doc.moveDown(0.6);
  }

  const amtBoxY = doc.y;
  doc.rect(PAGE_MARGIN, amtBoxY, CONTENT_WIDTH, 40).fillAndStroke("#EFF6FF", "#93C5FD");
  doc
    .fillColor("#1E3A8A")
    .fontSize(12.5)
    .font("Helvetica-Bold")
    .text(`Total Amount Paid: ${formatPKRAbs(payment.amountPaisa)}`, PAGE_MARGIN + 12, amtBoxY + 13, {
      width: CONTENT_WIDTH - 24,
    });
  doc.y = amtBoxY + 52;

  doc
    .fillColor("#0F172A")
    .fontSize(10.5)
    .font("Helvetica-Bold")
    .text("Bill Allocations & Advance Breakdown", PAGE_MARGIN, doc.y);
  doc.moveDown(0.4);

  const allocs = payment.allocations ?? [];
  if (allocs.length === 0) {
    doc.fontSize(9).font("Helvetica").text("No allocations recorded.", PAGE_MARGIN, doc.y);
  } else {
    for (const a of allocs) {
      const label = a.purchaseBillId
        ? `Bill ${a.billInternalRef || a.purchaseBillId}${
            a.vendorBillNumber ? ` (Vendor #${a.vendorBillNumber})` : ""
          }`
        : "On-Account Vendor Advance (Unallocated)";
      const lineText = `• ${label}: ${formatPKRAbs(a.allocatedPaisa)} [${a.status.toUpperCase()}]`;
      const h = doc.heightOfString(lineText, { width: CONTENT_WIDTH });
      ensureSpace(doc, h + 6);
      doc.fontSize(9).font("Helvetica").fillColor("#0F172A").text(lineText, PAGE_MARGIN, doc.y, {
        width: CONTENT_WIDTH,
      });
      doc.y += 4;
    }
  }

  if (payment.status === "voided" && payment.voidReason) {
    ensureSpace(doc, 28);
    doc
      .moveDown(0.6)
      .font("Helvetica-Bold")
      .fontSize(8.5)
      .fillColor("#BE123C")
      .text(`VOIDED: ${payment.voidReason}`, PAGE_MARGIN, doc.y, { width: CONTENT_WIDTH });
  }

  ensureSpace(doc, 64);
  const sigY = doc.y + 28;
  doc.font("Helvetica").fontSize(8.5).fillColor("#475569");
  doc.text("___________________________", PAGE_MARGIN, sigY, { width: 220 });
  doc.text("___________________________", PAGE_MARGIN + 290, sigY, { width: 220 });
  doc.text("Prepared By (Accountant)", PAGE_MARGIN, sigY + 14, { width: 220 });
  doc.text("Approved By / Vendor Receipt", PAGE_MARGIN + 290, sigY + 14, { width: 220 });

  return finalize();
}

export async function generatePurchaseRegisterPdf(params: {
  bills: PurchaseBill[];
  vendorFilterLabel: string;
  dateFrom?: string;
  dateTo?: string;
  exportedBy: string;
  isDemo: boolean;
}): Promise<Buffer> {
  const { doc, finalize } = createPdfBuilder();

  drawDocumentBanner(
    doc,
    "Purchase Bills Register Report",
    `Filter: ${params.vendorFilterLabel}`,
    [
      `Period: ${params.dateFrom ? formatDatePK(params.dateFrom) : "Beginning"} to ${
        params.dateTo ? formatDatePK(params.dateTo) : "Present"
      }`,
      `Generated: ${formatDateTimePK(new Date().toISOString())} by ${params.exportedBy} | Records: ${
        params.bills.length
      }`,
    ],
    params.isDemo
  );

  const colX = [36, 102, 224, 282, 344, 412, 480];
  const colW = [62, 118, 54, 58, 64, 64, 78];

  const drawHeader = () => {
    const y = doc.y;
    doc.rect(PAGE_MARGIN, y, CONTENT_WIDTH, 20).fill("#1E293B");
    doc.fillColor("#FFFFFF").font("Helvetica-Bold").fontSize(7.5);
    doc.text("Ref", colX[0] + 4, y + 6, { width: colW[0] });
    doc.text("Vendor", colX[1] + 2, y + 6, { width: colW[1] });
    doc.text("Date", colX[2] + 2, y + 6, { width: colW[2] });
    doc.text("Category", colX[3] + 2, y + 6, { width: colW[3] });
    doc.text("Total", colX[4], y + 6, { width: colW[4], align: "right" });
    doc.text("Paid", colX[5], y + 6, { width: colW[5], align: "right" });
    doc.text("Remaining", colX[6], y + 6, { width: colW[6], align: "right" });
    doc.font("Helvetica").fillColor("#0F172A");
    doc.y = y + 22;
  };

  drawHeader();

  let sumTotal = 0;
  let sumPaid = 0;
  let sumRemaining = 0;

  for (const b of params.bills) {
    if (b.status === "posted") {
      sumTotal += b.totalPaisa;
      sumPaid += b.allocatedPaisa;
      sumRemaining += b.remainingPaisa;
    }
    doc.font("Helvetica").fontSize(7.5);
    const vText = `${b.vendorName || "—"}${b.status === "voided" ? " [VOID]" : ""}`;
    const h = doc.heightOfString(vText, { width: colW[1] });
    const rowH = Math.max(18, h + 8);
    ensureSpace(doc, rowH + 4, drawHeader);

    const y = doc.y;
    doc.fillColor(b.status === "voided" ? "#94A3B8" : "#0F172A");
    doc.text(b.internalRef, colX[0] + 4, y + 4, { width: colW[0] });
    doc.text(vText, colX[1] + 2, y + 4, { width: colW[1] });
    doc.text(formatDatePK(b.billDate), colX[2] + 2, y + 4, { width: colW[2] });
    doc.text(b.primaryCategoryName || "—", colX[3] + 2, y + 4, { width: colW[3] });
    doc.text(formatPKRAbs(b.totalPaisa), colX[4], y + 4, { width: colW[4], align: "right" });
    doc.text(formatPKRAbs(b.allocatedPaisa), colX[5], y + 4, { width: colW[5], align: "right" });
    doc.text(formatPKRAbs(b.remainingPaisa), colX[6], y + 4, { width: colW[6], align: "right" });

    doc
      .moveTo(PAGE_MARGIN, y + rowH)
      .lineTo(PAGE_MARGIN + CONTENT_WIDTH, y + rowH)
      .strokeColor("#E2E8F0")
      .lineWidth(0.5)
      .stroke();
    doc.y = y + rowH + 2;
  }

  ensureSpace(doc, 26);
  const totY = doc.y + 4;
  doc.rect(PAGE_MARGIN, totY, CONTENT_WIDTH, 22).fill("#F1F5F9");
  doc.font("Helvetica-Bold").fontSize(8).fillColor("#0F172A");
  doc.text("Posted Bills Totals:", colX[0] + 4, totY + 6, { width: 280 });
  doc.text(formatPKRAbs(sumTotal), colX[4], totY + 6, { width: colW[4], align: "right" });
  doc.text(formatPKRAbs(sumPaid), colX[5], totY + 6, { width: colW[5], align: "right" });
  doc.text(formatPKRAbs(sumRemaining), colX[6], totY + 6, { width: colW[6], align: "right" });

  return finalize();
}

export async function generatePaymentRegisterPdf(params: {
  payments: Payment[];
  vendorFilterLabel: string;
  dateFrom?: string;
  dateTo?: string;
  exportedBy: string;
  isDemo: boolean;
}): Promise<Buffer> {
  const { doc, finalize } = createPdfBuilder();

  drawDocumentBanner(
    doc,
    "Payment Register Report",
    `Filter: ${params.vendorFilterLabel}`,
    [
      `Period: ${params.dateFrom ? formatDatePK(params.dateFrom) : "Beginning"} to ${
        params.dateTo ? formatDatePK(params.dateTo) : "Present"
      }`,
      `Generated: ${formatDateTimePK(new Date().toISOString())} by ${params.exportedBy} | Records: ${
        params.payments.length
      }`,
    ],
    params.isDemo
  );

  const colX = [36, 104, 224, 282, 352, 420, 488];
  const colW = [64, 116, 54, 66, 64, 64, 70];

  const drawHeader = () => {
    const y = doc.y;
    doc.rect(PAGE_MARGIN, y, CONTENT_WIDTH, 20).fill("#1E293B");
    doc.fillColor("#FFFFFF").font("Helvetica-Bold").fontSize(7.5);
    doc.text("Voucher #", colX[0] + 4, y + 6, { width: colW[0] });
    doc.text("Vendor", colX[1] + 2, y + 6, { width: colW[1] });
    doc.text("Date", colX[2] + 2, y + 6, { width: colW[2] });
    doc.text("Method", colX[3] + 2, y + 6, { width: colW[3] });
    doc.text("Amount", colX[4], y + 6, { width: colW[4], align: "right" });
    doc.text("Allocated", colX[5], y + 6, { width: colW[5], align: "right" });
    doc.text("Advance", colX[6], y + 6, { width: colW[6], align: "right" });
    doc.font("Helvetica").fillColor("#0F172A");
    doc.y = y + 22;
  };

  drawHeader();

  let sumAmt = 0;
  let sumAlloc = 0;
  let sumAdv = 0;

  for (const p of params.payments) {
    if (p.status === "posted") {
      sumAmt += p.amountPaisa;
      sumAlloc += p.allocatedToBillsPaisa;
      sumAdv += p.unallocatedAdvancePaisa;
    }
    doc.font("Helvetica").fontSize(7.5);
    const vText = `${p.vendorName || "—"}${p.status === "voided" ? " [VOID]" : ""}`;
    const h = doc.heightOfString(vText, { width: colW[1] });
    const rowH = Math.max(18, h + 8);
    ensureSpace(doc, rowH + 4, drawHeader);

    const y = doc.y;
    doc.fillColor(p.status === "voided" ? "#94A3B8" : "#0F172A");
    doc.text(p.voucherNumber, colX[0] + 4, y + 4, { width: colW[0] });
    doc.text(vText, colX[1] + 2, y + 4, { width: colW[1] });
    doc.text(formatDatePK(p.paymentDate), colX[2] + 2, y + 4, { width: colW[2] });
    doc.text(p.method, colX[3] + 2, y + 4, { width: colW[3] });
    doc.text(formatPKRAbs(p.amountPaisa), colX[4], y + 4, { width: colW[4], align: "right" });
    doc.text(formatPKRAbs(p.allocatedToBillsPaisa), colX[5], y + 4, {
      width: colW[5],
      align: "right",
    });
    doc.text(
      p.unallocatedAdvancePaisa > 0 ? formatPKRAbs(p.unallocatedAdvancePaisa) : "—",
      colX[6],
      y + 4,
      { width: colW[6], align: "right" }
    );

    doc
      .moveTo(PAGE_MARGIN, y + rowH)
      .lineTo(PAGE_MARGIN + CONTENT_WIDTH, y + rowH)
      .strokeColor("#E2E8F0")
      .lineWidth(0.5)
      .stroke();
    doc.y = y + rowH + 2;
  }

  ensureSpace(doc, 26);
  const totY = doc.y + 4;
  doc.rect(PAGE_MARGIN, totY, CONTENT_WIDTH, 22).fill("#F1F5F9");
  doc.font("Helvetica-Bold").fontSize(8).fillColor("#0F172A");
  doc.text("Posted Payments Totals:", colX[0] + 4, totY + 6, { width: 280 });
  doc.text(formatPKRAbs(sumAmt), colX[4], totY + 6, { width: colW[4], align: "right" });
  doc.text(formatPKRAbs(sumAlloc), colX[5], totY + 6, { width: colW[5], align: "right" });
  doc.text(formatPKRAbs(sumAdv), colX[6], totY + 6, { width: colW[6], align: "right" });

  return finalize();
}

export async function generateOutstandingAndAgingPdf(params: {
  vendors: VendorSummary[];
  agingRows: AgingReportRow[];
  exportedBy: string;
  isDemo: boolean;
  asOfDate?: string;
}): Promise<Buffer> {
  const { doc, finalize } = createPdfBuilder();

  drawDocumentBanner(
    doc,
    "Vendor Outstanding & Aging Report",
    "Accounts Payable & Unpaid Bill Aging",
    [
      `As Of Date: ${params.asOfDate ? formatDatePK(params.asOfDate) : formatDatePK(new Date().toISOString())}`,
      `Generated: ${formatDateTimePK(new Date().toISOString())} by ${params.exportedBy}`,
    ],
    params.isDemo
  );

  doc
    .fontSize(10.5)
    .fillColor("#1E3A8A")
    .font("Helvetica-Bold")
    .text("1. Vendor Outstanding Summary", PAGE_MARGIN, doc.y);
  doc.moveDown(0.35);

  const vColX = [36, 194, 300, 386, 466];
  const vColW = [154, 102, 82, 76, 92];

  const drawVendorHeader = () => {
    const y = doc.y;
    doc.rect(PAGE_MARGIN, y, CONTENT_WIDTH, 20).fill("#1E293B");
    doc.fillColor("#FFFFFF").font("Helvetica-Bold").fontSize(7.5);
    doc.text("Vendor", vColX[0] + 4, y + 6, { width: vColW[0] });
    doc.text("Categories", vColX[1] + 2, y + 6, { width: vColW[1] });
    doc.text("Purchases", vColX[2], y + 6, { width: vColW[2], align: "right" });
    doc.text("Payments", vColX[3], y + 6, { width: vColW[3], align: "right" });
    doc.text("Net Balance", vColX[4], y + 6, { width: vColW[4], align: "right" });
    doc.font("Helvetica").fillColor("#0F172A");
    doc.y = y + 22;
  };

  drawVendorHeader();

  const sorted = [...params.vendors].sort((a, b) => b.currentBalancePaisa - a.currentBalancePaisa);
  for (const v of sorted) {
    const catStr = v.categories.map((c) => c.name).join(", ") || "—";
    const bal = formatVendorBalance(v.currentBalancePaisa);
    doc.font("Helvetica").fontSize(7.5);
    const h = Math.max(
      doc.heightOfString(v.name, { width: vColW[0] }),
      doc.heightOfString(catStr, { width: vColW[1] })
    );
    const rowH = Math.max(18, h + 8);
    ensureSpace(doc, rowH + 4, drawVendorHeader);

    const y = doc.y;
    doc.fillColor("#0F172A");
    doc.text(v.name, vColX[0] + 4, y + 4, { width: vColW[0] });
    doc.text(catStr, vColX[1] + 2, y + 4, { width: vColW[1] });
    doc.text(formatPKRAbs(v.totalPurchasesPaisa), vColX[2], y + 4, {
      width: vColW[2],
      align: "right",
    });
    doc.text(formatPKRAbs(v.totalPaymentsPaisa), vColX[3], y + 4, {
      width: vColW[3],
      align: "right",
    });
    doc
      .fillColor(bal.direction === "advance" ? "#047857" : "#0F172A")
      .font("Helvetica-Bold")
      .text(bal.shortLabel, vColX[4], y + 4, { width: vColW[4], align: "right" });

    doc
      .moveTo(PAGE_MARGIN, y + rowH)
      .lineTo(PAGE_MARGIN + CONTENT_WIDTH, y + rowH)
      .strokeColor("#E2E8F0")
      .lineWidth(0.5)
      .stroke();
    doc.y = y + rowH + 2;
  }

  ensureSpace(doc, 60);
  doc.y += 14;
  doc
    .fontSize(10.5)
    .fillColor("#1E3A8A")
    .font("Helvetica-Bold")
    .text("2. Unpaid Bills Aging Breakdown", PAGE_MARGIN, doc.y);
  doc.moveDown(0.35);

  const aColX = [36, 92, 166, 304, 376, 426, 488];
  const aColW = [52, 70, 134, 68, 46, 58, 70];

  const drawAgingHeader = () => {
    const y = doc.y;
    doc.rect(PAGE_MARGIN, y, CONTENT_WIDTH, 20).fill("#1E293B");
    doc.fillColor("#FFFFFF").font("Helvetica-Bold").fontSize(7.5);
    doc.text("Bucket", aColX[0] + 4, y + 6, { width: aColW[0] });
    doc.text("Bill Ref", aColX[1] + 2, y + 6, { width: aColW[1] });
    doc.text("Vendor", aColX[2] + 2, y + 6, { width: aColW[2] });
    doc.text("Bill Date", aColX[3] + 2, y + 6, { width: aColW[3] });
    doc.text("Age", aColX[4], y + 6, { width: aColW[4], align: "right" });
    doc.text("Paid", aColX[5], y + 6, { width: aColW[5], align: "right" });
    doc.text("Remaining", aColX[6], y + 6, { width: aColW[6], align: "right" });
    doc.font("Helvetica").fillColor("#0F172A");
    doc.y = y + 22;
  };

  drawAgingHeader();

  for (const row of params.agingRows) {
    doc.font("Helvetica").fontSize(7.5);
    const h = doc.heightOfString(row.vendorName, { width: aColW[2] });
    const rowH = Math.max(18, h + 8);
    ensureSpace(doc, rowH + 4, drawAgingHeader);

    const y = doc.y;
    doc.fillColor(row.bucket === "90+" ? "#BE123C" : "#0F172A");
    doc.text(`${row.bucket}d`, aColX[0] + 4, y + 4, { width: aColW[0] });
    doc.fillColor("#0F172A");
    doc.text(row.internalRef, aColX[1] + 2, y + 4, { width: aColW[1] });
    doc.text(row.vendorName, aColX[2] + 2, y + 4, { width: aColW[2] });
    doc.text(formatDatePK(row.billDate), aColX[3] + 2, y + 4, { width: aColW[3] });
    doc.text(`${row.ageDays}d`, aColX[4], y + 4, { width: aColW[4], align: "right" });
    doc.text(formatPKRAbs(row.allocatedPaisa), aColX[5], y + 4, {
      width: aColW[5],
      align: "right",
    });
    doc.font("Helvetica-Bold").text(formatPKRAbs(row.remainingPaisa), aColX[6], y + 4, {
      width: aColW[6],
      align: "right",
    });

    doc
      .moveTo(PAGE_MARGIN, y + rowH)
      .lineTo(PAGE_MARGIN + CONTENT_WIDTH, y + rowH)
      .strokeColor("#E2E8F0")
      .lineWidth(0.5)
      .stroke();
    doc.y = y + rowH + 2;
  }

  return finalize();
}

import ExcelJS from "exceljs";
import { formatDatePK, formatDateTimePK, formatPKRAbs, formatVendorBalance } from "@/lib/format";
import type { DataRepository } from "@/lib/db/repository";

type ExportDataset = Awaited<ReturnType<DataRepository["getAllExportDataset"]>>;

export async function generateMultiSheetWorkbookBuffer(
  dataset: ExportDataset,
  meta: {
    exportedBy: string;
    dateFrom?: string;
    dateTo?: string;
    vendorNameFilter?: string;
  }
): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = "RCG Purchasing & Vendor Khata OS";
  wb.created = new Date();

  const exportedAt = formatDateTimePK(new Date().toISOString());
  const rangeLabel =
    meta.dateFrom || meta.dateTo
      ? `${meta.dateFrom || "Start"} to ${meta.dateTo || "Present"}`
      : "All Dates";

  const addHeaderBanner = (sheet: ExcelJS.Worksheet, title: string, colCount: number) => {
    sheet.addRow([`RCG Purchasing & Vendor Khata OS — ${title}`]);
    sheet.getRow(1).font = { bold: true, size: 13 };
    sheet.addRow([
      `Currency: PKR | Timezone: Asia/Karachi | Exported: ${exportedAt} | By: ${meta.exportedBy} | Filter: ${
        meta.vendorNameFilter || "All Vendors"
      } (${rangeLabel})`,
    ]);
    sheet.getRow(2).font = { italic: true, size: 9, color: { argb: "FF475569" } };
    sheet.addRow([]);
    if (colCount > 1) {
      sheet.mergeCells(1, 1, 1, colCount);
      sheet.mergeCells(2, 1, 2, colCount);
    }
  };

  const styleTableHeader = (sheet: ExcelJS.Worksheet, rowIndex: number) => {
    const row = sheet.getRow(rowIndex);
    row.font = { bold: true, color: { argb: "FFFFFFFF" } };
    row.fill = {
      type: "pattern",
      pattern: "solid",
      fgColor: { argb: "FF1E293B" },
    };
  };

  // 1. Vendors
  const wsVendors = wb.addWorksheet("Vendors");
  addHeaderBanner(wsVendors, "Vendors Directory & Balances (PKR)", 10);
  wsVendors.addRow([
    "Vendor ID",
    "Name",
    "Company",
    "Phone",
    "Categories",
    "Status",
    "Opening Balance (PKR)",
    "Total Purchases (PKR)",
    "Total Payments (PKR)",
    "Current Balance (PKR & Type)",
  ]);
  styleTableHeader(wsVendors, 4);
  for (const v of dataset.vendors) {
    const bal = formatVendorBalance(v.currentBalancePaisa);
    wsVendors.addRow([
      v.id,
      v.name,
      v.company || "",
      v.phone || "",
      v.categories.map((c) => c.name).join(", "),
      v.status.toUpperCase(),
      v.openingBalancePaisa / 100,
      v.totalPurchasesPaisa / 100,
      v.totalPaymentsPaisa / 100,
      bal.fullText,
    ]);
  }
  wsVendors.columns.forEach((c) => {
    c.width = 22;
  });

  // 2. Opening Balances
  const wsOpening = wb.addWorksheet("Opening Balances");
  addHeaderBanner(wsOpening, "Vendor Opening Balances (PKR)", 7);
  wsOpening.addRow([
    "Opening ID",
    "Vendor ID",
    "Vendor Name",
    "Type",
    "Amount (PKR)",
    "Effective Date",
    "Note",
  ]);
  styleTableHeader(wsOpening, 4);
  const vendorNameById = new Map(dataset.vendors.map((v) => [v.id, v.name]));
  for (const ob of dataset.openingBalances) {
    wsOpening.addRow([
      ob.id,
      ob.vendorId,
      vendorNameById.get(ob.vendorId) || "",
      ob.balanceType.toUpperCase(),
      ob.amountPaisa / 100,
      ob.effectiveDate,
      ob.note || "",
    ]);
  }
  wsOpening.columns.forEach((c) => {
    c.width = 22;
  });

  // 3. Purchases
  const wsPurchases = wb.addWorksheet("Purchases");
  addHeaderBanner(wsPurchases, "Purchase Bills Register (PKR)", 11);
  wsPurchases.addRow([
    "Internal Ref",
    "Vendor Bill #",
    "Vendor",
    "Bill Date",
    "Received Date",
    "Mode",
    "Primary Category",
    "Total (PKR)",
    "Allocated Paid (PKR)",
    "Remaining (PKR)",
    "Status",
  ]);
  styleTableHeader(wsPurchases, 4);
  for (const b of dataset.bills) {
    wsPurchases.addRow([
      b.internalRef,
      b.vendorBillNumber || "",
      b.vendorName || "",
      b.billDate,
      b.receivedDate || "",
      b.mode.toUpperCase(),
      b.primaryCategoryName || "",
      b.totalPaisa / 100,
      b.allocatedPaisa / 100,
      b.remainingPaisa / 100,
      b.status.toUpperCase(),
    ]);
  }
  wsPurchases.columns.forEach((c) => {
    c.width = 18;
  });

  // 4. Purchase Items
  const wsItems = wb.addWorksheet("Purchase Items");
  addHeaderBanner(wsItems, "Itemized Bill Lines (PKR)", 8);
  wsItems.addRow([
    "Bill Ref",
    "Vendor",
    "Description",
    "Category",
    "Quantity",
    "Unit",
    "Rate (PKR)",
    "Line Total (PKR)",
  ]);
  styleTableHeader(wsItems, 4);
  for (const it of dataset.items) {
    wsItems.addRow([
      it.billInternalRef,
      it.vendorName,
      it.description,
      it.categoryName || "",
      it.quantity,
      it.unit,
      it.ratePaisa / 100,
      it.lineTotalPaisa / 100,
    ]);
  }
  wsItems.columns.forEach((c) => {
    c.width = 20;
  });

  // 5. Payments
  const wsPayments = wb.addWorksheet("Payments");
  addHeaderBanner(wsPayments, "Payments Register (PKR)", 10);
  wsPayments.addRow([
    "Voucher #",
    "Vendor",
    "Payment Date",
    "Method",
    "Reference / Cheque #",
    "Amount (PKR)",
    "Allocated to Bills (PKR)",
    "Unallocated Advance (PKR)",
    "Status",
    "Notes",
  ]);
  styleTableHeader(wsPayments, 4);
  for (const p of dataset.payments) {
    wsPayments.addRow([
      p.voucherNumber,
      p.vendorName || "",
      p.paymentDate,
      p.method,
      p.reference || "",
      p.amountPaisa / 100,
      p.allocatedToBillsPaisa / 100,
      p.unallocatedAdvancePaisa / 100,
      p.status.toUpperCase(),
      p.notes || "",
    ]);
  }
  wsPayments.columns.forEach((c) => {
    c.width = 20;
  });

  // 6. Allocations
  const wsAllocations = wb.addWorksheet("Allocations");
  addHeaderBanner(wsAllocations, "Payment Allocations (PKR)", 6);
  wsAllocations.addRow([
    "Voucher #",
    "Vendor",
    "Bill Ref (Blank = Advance)",
    "Vendor Bill #",
    "Allocated (PKR)",
    "Status",
  ]);
  styleTableHeader(wsAllocations, 4);
  for (const a of dataset.allocations) {
    wsAllocations.addRow([
      a.voucherNumber,
      a.vendorName,
      a.billInternalRef || "ON-ACCOUNT ADVANCE",
      a.vendorBillNumber || "",
      a.allocatedPaisa / 100,
      a.status.toUpperCase(),
    ]);
  }
  wsAllocations.columns.forEach((c) => {
    c.width = 22;
  });

  // 7. Ledger
  const wsLedger = wb.addWorksheet("Ledger");
  addHeaderBanner(wsLedger, "Vendor Ledger Transactions (PKR)", 9);
  wsLedger.addRow([
    "Vendor",
    "Date",
    "Ref Code",
    "Type",
    "Description",
    `${dataset.organization.preferences.debitLabel} (PKR)`,
    `${dataset.organization.preferences.creditLabel} (PKR)`,
    "Running Balance (PKR)",
    "Entered By",
  ]);
  styleTableHeader(wsLedger, 4);
  for (const l of dataset.ledgerEntries) {
    const bal = formatVendorBalance(l.runningBalancePaisa);
    wsLedger.addRow([
      l.vendorName,
      formatDatePK(l.entryDate),
      l.referenceCode,
      l.entryType,
      l.description,
      l.debitPaisa / 100,
      l.creditPaisa / 100,
      bal.fullText,
      l.enteredByName,
    ]);
  }
  wsLedger.columns.forEach((c) => {
    c.width = 22;
  });

  // 8. Categories
  const wsCategories = wb.addWorksheet("Categories");
  addHeaderBanner(wsCategories, "Configured Purchasing Categories", 4);
  wsCategories.addRow(["Category ID", "Name", "Slug", "Active"]);
  styleTableHeader(wsCategories, 4);
  for (const c of dataset.categories) {
    wsCategories.addRow([c.id, c.name, c.slug, c.active ? "YES" : "NO"]);
  }
  wsCategories.columns.forEach((c) => {
    c.width = 22;
  });

  const arrayBuffer = await wb.xlsx.writeBuffer();
  return Buffer.from(arrayBuffer);
}

export async function generateVendorStatementExcelBuffer(params: {
  vendorName: string;
  vendorCompany?: string | null;
  vendorPhone?: string | null;
  openingCarryForwardPaisa: number;
  closingBalancePaisa: number;
  entries: ExportDataset["ledgerEntries"];
  debitLabel: string;
  creditLabel: string;
  dateFrom?: string;
  dateTo?: string;
  exportedBy: string;
}): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Vendor Statement");
  ws.addRow([`RCG Vendor Statement — ${params.vendorName}`]);
  ws.getRow(1).font = { bold: true, size: 14 };
  ws.addRow([
    `Company: ${params.vendorCompany || "—"} | Phone: ${params.vendorPhone || "—"} | Currency: PKR | Timezone: Asia/Karachi`,
  ]);
  ws.addRow([
    `Period: ${params.dateFrom || "Beginning"} to ${params.dateTo || "Present"} | Exported: ${formatDateTimePK(
      new Date().toISOString()
    )} | By: ${params.exportedBy}`,
  ]);
  ws.addRow([
    `Opening Balance: ${formatVendorBalance(params.openingCarryForwardPaisa).fullText} | Closing Balance: ${
      formatVendorBalance(params.closingBalancePaisa).fullText
    }`,
  ]);
  ws.addRow([]);
  ws.addRow([
    "Date",
    "Reference",
    "Description",
    `${params.debitLabel} (PKR)`,
    `${params.creditLabel} (PKR)`,
    "Running Balance (PKR)",
    "Entered By",
  ]);
  const hdr = ws.getRow(6);
  hdr.font = { bold: true, color: { argb: "FFFFFFFF" } };
  hdr.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF1E293B" } };

  if (params.dateFrom) {
    ws.addRow([
      params.dateFrom,
      "CARRY-FWD",
      "Balance brought forward before period",
      0,
      0,
      formatVendorBalance(params.openingCarryForwardPaisa).fullText,
      "System",
    ]);
  }

  for (const e of params.entries) {
    ws.addRow([
      e.entryDate,
      e.referenceCode,
      e.description,
      e.debitPaisa / 100,
      e.creditPaisa / 100,
      formatVendorBalance(e.runningBalancePaisa).fullText,
      e.enteredByName,
    ]);
  }

  ws.addRow([]);
  ws.addRow([
    "TOTALS / CLOSING",
    "",
    "",
    params.entries.reduce((s, e) => s + e.debitPaisa, 0) / 100,
    params.entries.reduce((s, e) => s + e.creditPaisa, 0) / 100,
    formatPKRAbs(params.closingBalancePaisa) +
      (params.closingBalancePaisa > 0
        ? " Payable"
        : params.closingBalancePaisa < 0
        ? " Vendor Advance"
        : " Settled"),
    "",
  ]);

  ws.columns.forEach((c) => {
    c.width = 22;
  });

  const buf = await wb.xlsx.writeBuffer();
  return Buffer.from(buf);
}

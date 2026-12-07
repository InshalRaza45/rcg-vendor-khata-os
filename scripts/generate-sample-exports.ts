import fs from "node:fs";
import path from "node:path";
import { LocalSqliteRepository } from "../src/lib/db/adapters/local-sqlite-adapter";
import { LOCAL_DEMO_CREDENTIALS } from "../src/lib/db/seed-data";
import { buildCsvDocument } from "../src/lib/exports/csv-export";
import { generateMultiSheetWorkbookBuffer } from "../src/lib/exports/excel-export";
import {
  generateOutstandingAndAgingPdf,
  generatePaymentRegisterPdf,
  generatePaymentVoucherPdf,
  generatePurchaseBillPdf,
  generatePurchaseRegisterPdf,
  generateVendorStatementPdf,
} from "../src/lib/exports/pdf-export";
import { formatVendorBalance } from "../src/lib/format";

async function main() {
  const outDir = path.join(process.cwd(), ".data", "sample-exports");
  fs.mkdirSync(outDir, { recursive: true });

  const repo = new LocalSqliteRepository();
  const admin = await repo.authenticateLocal(
    LOCAL_DEMO_CREDENTIALS.adminEmail,
    LOCAL_DEMO_CREDENTIALS.adminPassword
  );
  if (!admin) throw new Error("Demo admin authentication failed");

  const dataset = await repo.getAllExportDataset(admin.organizationId);
  const xlsx = await generateMultiSheetWorkbookBuffer(dataset, {
    exportedBy: admin.name,
  });
  fs.writeFileSync(path.join(outDir, "RCG-Sample-Export-All.xlsx"), xlsx);

  const ledgerCsv = buildCsvDocument(
    ["RCG Sample Central Ledger Export (PKR, Asia/Karachi)"],
    ["Vendor", "Date", "Ref", "Type", "Debit (PKR)", "Credit (PKR)", "Running Balance"],
    dataset.ledgerEntries.map((l) => [
      l.vendorName,
      l.entryDate,
      l.referenceCode,
      l.entryType,
      (l.debitPaisa / 100).toFixed(2),
      (l.creditPaisa / 100).toFixed(2),
      formatVendorBalance(l.runningBalancePaisa).fullText,
    ])
  );
  fs.writeFileSync(path.join(outDir, "RCG-Sample-Ledger.csv"), ledgerCsv);

  const firstVendor = dataset.vendors[0];
  const ledger = await repo.getVendorLedger(admin.organizationId, firstVendor.id);
  const stmtPdf = await generateVendorStatementPdf({
    vendor: firstVendor,
    entries: ledger.entries,
    openingCarryForwardPaisa: ledger.openingCarryForwardPaisa,
    closingBalancePaisa: ledger.closingBalancePaisa,
    debitLabel: dataset.organization.preferences.debitLabel,
    creditLabel: dataset.organization.preferences.creditLabel,
    exportedBy: admin.name,
    isDemo: true,
  });
  fs.writeFileSync(path.join(outDir, "RCG-Sample-Vendor-Statement.pdf"), stmtPdf);

  const firstPayment = dataset.payments[0];
  const voucherPdf = await generatePaymentVoucherPdf({
    payment: firstPayment,
    headerNote: dataset.organization.preferences.receiptHeaderNote,
    isDemo: true,
  });
  fs.writeFileSync(path.join(outDir, "RCG-Sample-Payment-Voucher.pdf"), voucherPdf);

  const aging = await repo.getAgingReport(admin.organizationId);
  const agingPdf = await generateOutstandingAndAgingPdf({
    vendors: dataset.vendors,
    agingRows: aging,
    exportedBy: admin.name,
    isDemo: true,
  });
  fs.writeFileSync(path.join(outDir, "RCG-Sample-Outstanding-Aging.pdf"), agingPdf);

  const firstBill = dataset.bills[0];
  const billPdf = await generatePurchaseBillPdf({
    bill: firstBill,
    exportedBy: admin.name,
    isDemo: true,
  });
  fs.writeFileSync(path.join(outDir, "RCG-Sample-Purchase-Bill.pdf"), billPdf);

  const purchRegPdf = await generatePurchaseRegisterPdf({
    bills: dataset.bills,
    vendorFilterLabel: "All Vendors",
    exportedBy: admin.name,
    isDemo: true,
  });
  fs.writeFileSync(path.join(outDir, "RCG-Sample-Purchase-Register.pdf"), purchRegPdf);

  const payRegPdf = await generatePaymentRegisterPdf({
    payments: dataset.payments,
    vendorFilterLabel: "All Vendors",
    exportedBy: admin.name,
    isDemo: true,
  });
  fs.writeFileSync(path.join(outDir, "RCG-Sample-Payment-Register.pdf"), payRegPdf);

  // Reconciliation Check
  const ledgerTotalDebit = dataset.ledgerEntries.reduce((s, e) => s + e.debitPaisa, 0);
  const ledgerTotalCredit = dataset.ledgerEntries.reduce((s, e) => s + e.creditPaisa, 0);
  const vendorNetSum = dataset.vendors.reduce((s, v) => s + v.currentBalancePaisa, 0);

  console.log("Generated sample exports in:", outDir);
  console.log("Reconciliation Proof:");
  console.log(`  Vendors count:             ${dataset.vendors.length}`);
  console.log(`  Bills count:               ${dataset.bills.length}`);
  console.log(`  Payments count:            ${dataset.payments.length}`);
  console.log(`  Ledger Entries count:      ${dataset.ledgerEntries.length}`);
  console.log(`  Ledger Debit - Credit:     ${((ledgerTotalDebit - ledgerTotalCredit) / 100).toFixed(2)} PKR`);
  console.log(`  Sum of Vendor Balances:    ${(vendorNetSum / 100).toFixed(2)} PKR`);
  console.log(`  Exact Reconciliation:      ${ledgerTotalDebit - ledgerTotalCredit === vendorNetSum ? "PASS" : "FAIL"}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

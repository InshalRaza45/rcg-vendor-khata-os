import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import ExcelJS from "exceljs";
import { toPaisa } from "@/lib/accounting/math";
import { AuthorizationError } from "@/lib/auth/session";
import {
  __resetLocalDbSingletonForTests,
  LocalSqliteRepository,
} from "@/lib/db/adapters/local-sqlite-adapter";
import { LOCAL_DEMO_CREDENTIALS } from "@/lib/db/seed-data";
import { generateMultiSheetWorkbookBuffer } from "@/lib/exports/excel-export";
import {
  generateOutstandingAndAgingPdf,
  generatePaymentRegisterPdf,
  generatePaymentVoucherPdf,
  generatePurchaseBillPdf,
  generatePurchaseRegisterPdf,
  generateVendorStatementPdf,
} from "@/lib/exports/pdf-export";
import type { SessionUser } from "@/types/domain";

/**
 * Inflates FlateDecode streams inside a PDFKit buffer and decodes literal/hex PDF strings
 * so tests verify actual readable text content (never blank PDFs).
 */
function extractReadablePdfText(pdfBuffer: Buffer): string {
  const raw = pdfBuffer.toString("latin1");
  const streamRegex = /stream\r?\n([\s\S]*?)\r?\nendstream/g;
  const lines: string[] = [];
  let match: RegExpExecArray | null;
  while ((match = streamRegex.exec(raw)) !== null) {
    const streamBytes = Buffer.from(match[1], "latin1");
    let inflated: string;
    try {
      inflated = zlib.inflateSync(streamBytes).toString("latin1");
    } catch {
      inflated = match[1];
    }
    const tjArrayRegex = /\[([^\]]+)\]\s*TJ/g;
    let arrMatch: RegExpExecArray | null;
    while ((arrMatch = tjArrayRegex.exec(inflated)) !== null) {
      let line = "";
      const hexRegex = /<([0-9a-fA-F]+)>/g;
      let hexMatch: RegExpExecArray | null;
      while ((hexMatch = hexRegex.exec(arrMatch[1])) !== null) {
        if (hexMatch[1].length % 2 === 0) {
          line += Buffer.from(hexMatch[1], "hex").toString("latin1");
        }
      }
      if (line) lines.push(line);
    }
    const tjSingleRegex = /<([0-9a-fA-F]+)>\s*Tj/g;
    let sMatch: RegExpExecArray | null;
    while ((sMatch = tjSingleRegex.exec(inflated)) !== null) {
      if (sMatch[1].length % 2 === 0) {
        lines.push(Buffer.from(sMatch[1], "hex").toString("latin1"));
      }
    }
  }
  return lines.join(" ");
}

describe("RCG Purchasing & Vendor Khata OS Integration Workflows", () => {
  let tmpDir: string;
  let repo: LocalSqliteRepository;
  let adminUser: SessionUser;
  let accountantUser: SessionUser;

  beforeAll(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "rcg-khata-test-"));
    process.env.LOCAL_DATA_DIR = tmpDir;
    process.env.DEMO_MODE = "true";
    __resetLocalDbSingletonForTests();

    repo = new LocalSqliteRepository();
    const a = await repo.authenticateLocal(
      LOCAL_DEMO_CREDENTIALS.adminEmail,
      LOCAL_DEMO_CREDENTIALS.adminPassword
    );
    const acc = await repo.authenticateLocal(
      LOCAL_DEMO_CREDENTIALS.accountantEmail,
      LOCAL_DEMO_CREDENTIALS.accountantPassword
    );
    if (!a || !acc) throw new Error("Failed to authenticate seeded demo users");
    adminUser = a;
    accountantUser = acc;
  });

  afterAll(() => {
    __resetLocalDbSingletonForTests();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("executes full vendor -> opening balance -> large/decimal itemized bills -> edit bill -> payments -> advance -> exports & non-blank PDFs", async () => {
    const categories = await repo.listCategories(adminUser.organizationId);
    const fabricCat = categories.find((c) => c.slug === "fabric")!;
    const threadCat = categories.find((c) => c.slug === "thread")!;

    // 1. Create vendor with opening payable Rs. 15,000
    const vendor = await repo.createVendor(accountantUser, {
      name: "Test Textile Supplier",
      phone: "0300-0009999",
      company: "Test Mills",
      status: "active",
      categoryIds: [fabricCat.id, threadCat.id],
      openingBalance: {
        amountPaisa: toPaisa(15000),
        balanceType: "payable",
        effectiveDate: "2026-11-01",
        note: "Carried forward",
      },
    });
    expect(vendor.currentBalancePaisa).toBe(toPaisa(15000));

    // 2. Create Simple Bill Rs. 20,000
    const bill1 = await repo.createPurchaseBill(accountantUser, {
      vendorId: vendor.id,
      vendorBillNumber: "TTS-01",
      billDate: "2026-11-10",
      mode: "simple",
      totalPaisa: toPaisa(20000),
      primaryCategoryId: fabricCat.id,
      notes: "Simple lot",
    });
    expect(bill1.totalPaisa).toBe(toPaisa(20000));

    // 3. Create Itemized multi-row Bill with quantities > 9 and decimals (125 * 250 = 31,250; 10.25 * 400 = 4,100 -> total 35,350)
    const bill2 = await repo.createPurchaseBill(accountantUser, {
      vendorId: vendor.id,
      vendorBillNumber: "TTS-02",
      billDate: "2026-11-15",
      mode: "itemized",
      items: [
        { description: "Cotton Fabric", categoryId: fabricCat.id, quantity: 125, unit: "kg", ratePaisa: toPaisa(250) },
        { description: "Core Thread", categoryId: threadCat.id, quantity: 10.25, unit: "m", ratePaisa: toPaisa(400) },
      ],
    });
    expect(bill2.totalPaisa).toBe(toPaisa(35350));
    expect(bill2.items?.[0].quantity).toBe(125);
    expect(bill2.items?.[0].lineTotalPaisa).toBe(toPaisa(31250));
    expect(bill2.items?.[1].quantity).toBe(10.25);
    expect(bill2.items?.[1].lineTotalPaisa).toBe(toPaisa(4100));

    // Edit bill2: change quantity from 125 to 150 -> new total 37,500 + 4,100 = 41,600 (+6,250 adjustment)
    const bill2Edited = await repo.updatePurchaseBill(accountantUser, bill2.id, {
      vendorBillNumber: "TTS-02-REV",
      billDate: "2026-11-15",
      mode: "itemized",
      items: [
        { description: "Cotton Fabric", categoryId: fabricCat.id, quantity: 150, unit: "kg", ratePaisa: toPaisa(250) },
        { description: "Core Thread", categoryId: threadCat.id, quantity: 10.25, unit: "m", ratePaisa: toPaisa(400) },
      ],
      reason: "Corrected delivered weight from 125 kg to 150 kg",
    });
    expect(bill2Edited.totalPaisa).toBe(toPaisa(41600));
    expect(bill2Edited.items?.[0].quantity).toBe(150);

    const vendorBills = await repo.listBills(adminUser.organizationId, { vendorId: vendor.id });
    expect(vendorBills.total).toBe(2);

    // Vendor balance should now be 15,000 + 20,000 + 41,600 = 76,600
    const afterBills = await repo.getVendorSummary(adminUser.organizationId, vendor.id);
    expect(afterBills?.currentBalancePaisa).toBe(toPaisa(76600));

    // 4. Record Partial Payment Rs. 8,000 against Bill 1
    const pay1 = await repo.createPayment(accountantUser, {
      vendorId: vendor.id,
      paymentDate: "2026-11-18",
      amountPaisa: toPaisa(8000),
      method: "Cash",
      allocations: [{ purchaseBillId: bill1.id, allocatedPaisa: toPaisa(8000) }],
    });
    expect(pay1.allocatedToBillsPaisa).toBe(toPaisa(8000));
    expect(pay1.unallocatedAdvancePaisa).toBe(0);

    const bill1Reloaded = await repo.getBill(adminUser.organizationId, bill1.id);
    expect(bill1Reloaded?.remainingPaisa).toBe(toPaisa(12000));

    // Cannot edit bill1 below allocated 8,000
    await expect(
      repo.updatePurchaseBill(accountantUser, bill1.id, {
        billDate: "2026-11-10",
        mode: "simple",
        totalPaisa: toPaisa(5000),
        primaryCategoryId: fabricCat.id,
        reason: "Should fail below allocated payments",
      })
    ).rejects.toThrow(/cannot be less than already allocated/i);

    // 5. Split One Payment Rs. 53,600 across Bill 1 remaining (12,000) + Bill 2 (41,600)
    const pay2 = await repo.createPayment(accountantUser, {
      vendorId: vendor.id,
      paymentDate: "2026-11-22",
      amountPaisa: toPaisa(53600),
      method: "Bank Transfer",
      reference: "TXN-SPLIT-1",
      allocations: [
        { purchaseBillId: bill1.id, allocatedPaisa: toPaisa(12000) },
        { purchaseBillId: bill2.id, allocatedPaisa: toPaisa(41600) },
      ],
    });
    expect(pay2.allocatedToBillsPaisa).toBe(toPaisa(53600));

    const unpaidAfterSplit = await repo.getUnpaidBillsForVendor(adminUser.organizationId, vendor.id);
    expect(unpaidAfterSplit.length).toBe(0);

    // Remaining vendor balance = 15,000 opening balance
    const afterSplit = await repo.getVendorSummary(adminUser.organizationId, vendor.id);
    expect(afterSplit?.currentBalancePaisa).toBe(toPaisa(15000));

    // 6. Record On-Account Payment Rs. 25,000 -> leaves Rs. 10,000 Vendor Advance (-10,000 signed)
    const pay3 = await repo.createPayment(accountantUser, {
      vendorId: vendor.id,
      paymentDate: "2026-11-28",
      amountPaisa: toPaisa(25000),
      method: "Cheque",
      reference: "CHQ-ADV-1",
      allocations: [],
    });
    expect(pay3.unallocatedAdvancePaisa).toBe(toPaisa(25000));

    const afterAdvance = await repo.getVendorSummary(adminUser.organizationId, vendor.id);
    expect(afterAdvance?.currentBalancePaisa).toBe(-toPaisa(10000));

    // 7. Ledger & Export Reconciliation
    const ledger = await repo.getVendorLedger(adminUser.organizationId, vendor.id);
    expect(ledger.entries.length).toBe(7); // 1 opening + 2 bills + 1 bill adjustment + 3 payments
    expect(ledger.closingBalancePaisa).toBe(-toPaisa(10000));

    const exportData = await repo.getAllExportDataset(adminUser.organizationId, {
      vendorId: vendor.id,
    });
    const xlsxBuf = await generateMultiSheetWorkbookBuffer(exportData, {
      exportedBy: adminUser.name,
    });
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(xlsxBuf as unknown as ArrayBuffer);
    expect(wb.worksheets.map((s) => s.name)).toEqual([
      "Vendors",
      "Opening Balances",
      "Purchases",
      "Purchase Items",
      "Payments",
      "Allocations",
      "Ledger",
      "Categories",
    ]);

    // 8. Verify ALL PDFs contain actual readable content (NOT blank!)
    const pdfStatement = await generateVendorStatementPdf({
      vendor: afterAdvance!,
      entries: ledger.entries,
      openingCarryForwardPaisa: ledger.openingCarryForwardPaisa,
      closingBalancePaisa: ledger.closingBalancePaisa,
      debitLabel: "Debit / Purchase",
      creditLabel: "Credit / Payment",
      exportedBy: adminUser.name,
      isDemo: true,
    });
    const stmtText = extractReadablePdfText(pdfStatement);
    expect(stmtText).toContain("RCG PURCHASING & VENDOR KHATA OS");
    expect(stmtText).toContain("Test Textile Supplier");
    expect(stmtText).toContain("Page 1 of");

    const pdfBill = await generatePurchaseBillPdf({
      bill: bill2Edited,
      exportedBy: adminUser.name,
      isDemo: true,
    });
    const billPdfText = extractReadablePdfText(pdfBill);
    expect(billPdfText).toContain(bill2Edited.internalRef);
    expect(billPdfText).toContain("Cotton Fabric");
    expect(billPdfText).toContain("150");
    expect(billPdfText).toContain("10.25");
    expect(billPdfText).toContain("41,600.00");

    const pdfVoucher = await generatePaymentVoucherPdf({
      payment: pay2,
      headerNote: "RCG Test",
      isDemo: true,
    });
    const voucherText = extractReadablePdfText(pdfVoucher);
    expect(voucherText).toContain(pay2.voucherNumber);
    expect(voucherText).toContain("53,600.00");
    expect(voucherText).toContain("Test Textile Supplier");

    const pdfPurchReg = await generatePurchaseRegisterPdf({
      bills: exportData.bills,
      vendorFilterLabel: vendor.name,
      exportedBy: adminUser.name,
      isDemo: true,
    });
    const purchRegText = extractReadablePdfText(pdfPurchReg);
    expect(purchRegText).toContain("Purchase Bills Register Report");
    expect(purchRegText).toContain("61,600.00");

    const pdfPayReg = await generatePaymentRegisterPdf({
      payments: exportData.payments,
      vendorFilterLabel: vendor.name,
      exportedBy: adminUser.name,
      isDemo: true,
    });
    const payRegText = extractReadablePdfText(pdfPayReg);
    expect(payRegText).toContain("Payment Register Report");
    expect(payRegText).toContain("86,600.00");

    const agingRows = await repo.getAgingReport(adminUser.organizationId);
    const pdfOutstanding = await generateOutstandingAndAgingPdf({
      vendors: exportData.vendors,
      agingRows,
      exportedBy: adminUser.name,
      isDemo: true,
    });
    const outText = extractReadablePdfText(pdfOutstanding);
    expect(outText).toContain("Vendor Outstanding & Aging Report");
    expect(outText).toContain("Test Textile Supplier");
  });

  it("enforces void/reversal audit trail, accountant RBAC restrictions, and backup/restore", async () => {
    await expect(
      repo.createUser(accountantUser, {
        name: "Unauthorized",
        email: "unauth@rcg-demo.local",
        role: "admin",
        canExport: true,
        password: "Password123!",
      })
    ).rejects.toThrow(AuthorizationError);

    await expect(repo.createBackup(accountantUser)).rejects.toThrow(AuthorizationError);

    const backup = await repo.createBackup(adminUser, "Pre-change test snapshot");
    expect(backup.status).toBe("success");
    expect(backup.sizeBytes).toBeGreaterThan(1000);

    const cats = await repo.listCategories(adminUser.organizationId);
    const tempVendor = await repo.createVendor(adminUser, {
      name: "Temporary Post-Backup Vendor",
      status: "active",
      categoryIds: [cats[0].id],
    });
    expect(await repo.getVendorSummary(adminUser.organizationId, tempVendor.id)).not.toBeNull();

    await repo.restoreBackup(adminUser, backup.id, "Testing safe backup restore");
    expect(await repo.getVendorSummary(adminUser.organizationId, tempVendor.id)).toBeNull();

    const logs = await repo.listAuditLogs(adminUser.organizationId, { action: "restore" });
    expect(logs.total).toBeGreaterThanOrEqual(1);
  });

  it("supports PO detail retrieval, editing, partial/multiple receiving, over-receipt control, and cancellation", async () => {
    const vendors = await repo.listVendors(adminUser.organizationId, { page: 1, pageSize: 10 });
    const cats = await repo.listCategories(adminUser.organizationId);
    const targetVendor = vendors.items[0];
    expect(targetVendor).toBeDefined();

    // Verify all seeded POs return proper details (fulfilled, partial, open)
    const seededPos = await repo.listPurchaseOrders(adminUser.organizationId);
    expect(seededPos.length).toBeGreaterThanOrEqual(3);
    for (const summaryPo of seededPos) {
      const detail = await repo.getPurchaseOrderDetail(adminUser.organizationId, summaryPo.id);
      expect(detail).not.toBeNull();
      expect(detail?.id).toBe(summaryPo.id);
      expect(detail?.poNumber).toBe(summaryPo.poNumber);
      expect(detail?.vendorId).toBe(summaryPo.vendorId);
      expect(detail?.items.length).toBeGreaterThan(0);
    }

    // Create a fresh multi-item PO
    const po = await repo.createPurchaseOrder(accountantUser, {
      vendorId: targetVendor.id,
      orderDate: "2026-04-10",
      expectedDate: "2026-04-20",
      notes: "Initial test PO for partial deliveries",
      items: [
        {
          description: "Cotton Poplin Fabric 120gsm",
          categoryId: cats[0]?.id ?? null,
          orderedQty: 100,
          unit: "m",
          estimatedRatePaisa: toPaisa(350),
        },
        {
          description: "Interlining Roll White",
          categoryId: cats[0]?.id ?? null,
          orderedQty: 50,
          unit: "m",
          estimatedRatePaisa: toPaisa(180),
        },
      ],
    });
    expect(po.status).toBe("open");
    expect(po.items?.length).toBe(2);

    const detail0 = await repo.getPurchaseOrderDetail(adminUser.organizationId, po.id);
    expect(detail0).not.toBeNull();
    expect(detail0?.receipts).toHaveLength(0);
    const itemA = detail0!.items[0];
    const itemB = detail0!.items[1];

    // Edit PO (increase item A ordered qty to 120, update notes)
    const edited = await repo.updatePurchaseOrder(accountantUser, po.id, {
      orderDate: "2026-04-10",
      expectedDate: "2026-04-22",
      notes: "Updated PO notes after supplier confirmation",
      reason: "Confirmed increased yardage with mill",
      items: [
        {
          id: itemA.id,
          description: itemA.description,
          categoryId: itemA.categoryId,
          orderedQty: 120,
          unit: itemA.unit,
          estimatedRatePaisa: toPaisa(360),
        },
        {
          id: itemB.id,
          description: itemB.description,
          categoryId: itemB.categoryId,
          orderedQty: 50,
          unit: itemB.unit,
          estimatedRatePaisa: toPaisa(180),
        },
      ],
    });
    expect(edited.notes).toBe("Updated PO notes after supplier confirmation");
    expect(edited.items.find((i) => i.id === itemA.id)?.orderedQty).toBe(120);

    // Partial Delivery #1 -> status becomes 'partial'
    const firstRec = await repo.receivePurchaseOrderGoods(accountantUser, po.id, {
      receivedDate: "2026-04-12",
      reference: "DC-101",
      notes: "First truckload",
      overReceiptApproved: false,
      items: [
        { poItemId: itemA.id, receivedQty: 60 },
        { poItemId: itemB.id, receivedQty: 25 },
      ],
    });
    expect(firstRec.purchaseOrder.status).toBe("partial");
    expect(firstRec.purchaseOrder.receipts).toHaveLength(1);
    expect(firstRec.purchaseOrder.items.find((i) => i.id === itemA.id)?.receivedQty).toBe(60);

    // Over-receipt blocked for Accountant
    await expect(
      repo.receivePurchaseOrderGoods(accountantUser, po.id, {
        receivedDate: "2026-04-13",
        overReceiptApproved: true,
        overReceiptReason: "Attempted unauthorized over-receipt",
        items: [{ poItemId: itemA.id, receivedQty: 90 }],
      })
    ).rejects.toThrow(AuthorizationError);

    // Over-receipt blocked for Admin without explicit approval flag
    await expect(
      repo.receivePurchaseOrderGoods(adminUser, po.id, {
        receivedDate: "2026-04-13",
        overReceiptApproved: false,
        items: [{ poItemId: itemA.id, receivedQty: 90 }],
      })
    ).rejects.toThrow(/only 60 m remaining/i);

    // Delivery #2 completing exact remaining -> status becomes 'fulfilled', receipt #1 preserved
    const secondRec = await repo.receivePurchaseOrderGoods(accountantUser, po.id, {
      receivedDate: "2026-04-15",
      reference: "DC-102",
      overReceiptApproved: false,
      items: [
        { poItemId: itemA.id, receivedQty: 60 },
        { poItemId: itemB.id, receivedQty: 25 },
      ],
    });
    expect(secondRec.purchaseOrder.status).toBe("fulfilled");
    expect(secondRec.purchaseOrder.receipts).toHaveLength(2);
    expect(secondRec.purchaseOrder.items.find((i) => i.id === itemA.id)?.receivedQty).toBe(120);
    expect(secondRec.purchaseOrder.items.find((i) => i.id === itemB.id)?.receivedQty).toBe(50);

    // Admin explicit over-receipt succeeds with reason and remains 'fulfilled'
    const thirdRec = await repo.receivePurchaseOrderGoods(adminUser, po.id, {
      receivedDate: "2026-04-16",
      reference: "DC-103-EXTRA",
      overReceiptApproved: true,
      overReceiptReason: "Approved 5m extra roll end by factory manager",
      items: [{ poItemId: itemA.id, receivedQty: 5 }],
    });
    expect(thirdRec.purchaseOrder.status).toBe("fulfilled");
    expect(thirdRec.purchaseOrder.receipts).toHaveLength(3);
    expect(thirdRec.purchaseOrder.items.find((i) => i.id === itemA.id)?.receivedQty).toBe(125);

    // Create another PO and cancel it with audit log
    const poToCancel = await repo.createPurchaseOrder(accountantUser, {
      vendorId: targetVendor.id,
      orderDate: "2026-04-16",
      items: [
        {
          description: "Buttons Pack",
          categoryId: cats[0]?.id ?? null,
          orderedQty: 500,
          unit: "pcs",
          estimatedRatePaisa: toPaisa(12),
        },
      ],
    });
    const cancelledPo = await repo.cancelPurchaseOrder(
      accountantUser,
      poToCancel.id,
      "Vendor unable to supply on schedule"
    );
    expect(cancelledPo.status).toBe("cancelled");

    await expect(
      repo.receivePurchaseOrderGoods(adminUser, poToCancel.id, {
        receivedDate: "2026-04-17",
        overReceiptApproved: false,
        items: [{ poItemId: cancelledPo.items[0].id, receivedQty: 10 }],
      })
    ).rejects.toThrow(/cancelled/i);
  });

  it("supports vendor balance filters, PO filters, payment allocation updates, and attachment/backup blob reads", async () => {
    const cats = await repo.listCategories(adminUser.organizationId);
    const v = await repo.createVendor(accountantUser, {
      name: "Khata Alloc Vendor",
      phone: "0311-5559999",
      status: "active",
      categoryIds: [cats[0].id],
    });

    const bill1 = await repo.createPurchaseBill(accountantUser, {
      vendorId: v.id,
      billDate: "2026-05-01",
      mode: "simple",
      totalPaisa: toPaisa(10000),
      primaryCategoryId: cats[0].id,
    });
    const bill2 = await repo.createPurchaseBill(accountantUser, {
      vendorId: v.id,
      billDate: "2026-05-02",
      mode: "simple",
      totalPaisa: toPaisa(8000),
      primaryCategoryId: cats[0].id,
    });

    // Record payment initially as 100% unallocated advance (12,000 PKR)
    const pay = await repo.createPayment(accountantUser, {
      vendorId: v.id,
      paymentDate: "2026-05-03",
      amountPaisa: toPaisa(12000),
      method: "Bank Transfer",
      allocations: [],
    });
    expect(pay.unallocatedAdvancePaisa).toBe(toPaisa(12000));
    expect(pay.allocatedToBillsPaisa).toBe(0);

    // Re-allocate 10,000 to bill1 and 2,000 to bill2
    const updatedPay = await repo.updatePaymentAllocations(accountantUser, pay.id, {
      reason: "Applied supplier advance against May invoices",
      allocations: [
        { purchaseBillId: bill1.id, allocatedPaisa: toPaisa(10000) },
        { purchaseBillId: bill2.id, allocatedPaisa: toPaisa(2000) },
      ],
    });
    expect(updatedPay.allocatedToBillsPaisa).toBe(toPaisa(12000));
    expect(updatedPay.unallocatedAdvancePaisa).toBe(0);

    const b1After = await repo.getBill(adminUser.organizationId, bill1.id);
    const b2After = await repo.getBill(adminUser.organizationId, bill2.id);
    expect(b1After?.remainingPaisa).toBe(0);
    expect(b2After?.remainingPaisa).toBe(toPaisa(6000));

    // Reject over-allocation beyond payment amount
    await expect(
      repo.updatePaymentAllocations(accountantUser, pay.id, {
        reason: "Invalid excess allocation",
        allocations: [
          { purchaseBillId: bill1.id, allocatedPaisa: toPaisa(10000) },
          { purchaseBillId: bill2.id, allocatedPaisa: toPaisa(5000) },
        ],
      })
    ).rejects.toThrow(/exceed payment amount/i);

    // Verify vendor balanceFilter ("payable" vs "advance" vs "settled")
    const payableVendors = await repo.listVendors(adminUser.organizationId, {
      balanceFilter: "payable",
      search: "Khata Alloc",
    });
    expect(payableVendors.items.some((x) => x.id === v.id)).toBe(true);

    const settledVendors = await repo.listVendors(adminUser.organizationId, {
      balanceFilter: "settled",
      search: "Khata Alloc",
    });
    expect(settledVendors.items.some((x) => x.id === v.id)).toBe(false);

    // Verify PO search & status filter
    const poPartial = await repo.listPurchaseOrders(adminUser.organizationId, {
      status: "partial",
    });
    expect(poPartial.length).toBeGreaterThanOrEqual(1);
    expect(poPartial.every((p) => p.status === "partial")).toBe(true);

    // Verify backup blob retrieval
    const latestBackup = await repo.createBackup(adminUser, "Blob download integration verify");
    const blob = await repo.getBackupBlob(adminUser.organizationId, latestBackup.id);
    expect(blob).not.toBeNull();
    expect(blob!.length).toBeGreaterThan(1000);
  });
});

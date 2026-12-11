import { NextResponse } from "next/server";
import { handleApiError, requireSessionUser } from "@/lib/auth/server";
import { assertCanExport } from "@/lib/auth/session";
import { getRepository, isDemoMode } from "@/lib/db";
import { buildCsvDocument } from "@/lib/exports/csv-export";
import {
  generateMultiSheetWorkbookBuffer,
  generateVendorStatementExcelBuffer,
} from "@/lib/exports/excel-export";
import {
  generateOutstandingAndAgingPdf,
  generatePaymentRegisterPdf,
  generatePurchaseRegisterPdf,
  generateVendorStatementPdf,
} from "@/lib/exports/pdf-export";
import { formatDateTimePK, formatVendorBalance, todayDatePK } from "@/lib/format";

import type { PaymentMethod } from "@/types/domain";

export async function GET(req: Request) {
  try {
    const user = await requireSessionUser();
    assertCanExport(user);

    const { searchParams } = new URL(req.url);
    const format = (searchParams.get("format") || "xlsx").toLowerCase();
    const scope = (searchParams.get("scope") || "all").toLowerCase();
    const vendorId = searchParams.get("vendorId") || undefined;
    const categoryId = searchParams.get("categoryId") || undefined;
    const paymentStatus =
      (searchParams.get("paymentStatus") as "unpaid" | "partial" | "paid" | "all" | null) || undefined;
    const status = (searchParams.get("status") as "posted" | "voided" | "all" | null) || undefined;
    const method = (searchParams.get("method") as PaymentMethod | "all" | null) || undefined;
    const search = searchParams.get("search") || undefined;
    const dateFrom = searchParams.get("dateFrom") || undefined;
    const dateTo = searchParams.get("dateTo") || undefined;

    const repo = getRepository();
    const org = await repo.getOrganization(user.organizationId);
    const stamp = todayDatePK();
    const rangeTag = dateFrom || dateTo ? `_${dateFrom || "start"}-to-${dateTo || "end"}` : "_all-dates";

    if (scope === "statement" && vendorId && vendorId !== "all") {
      const vendor = await repo.getVendorSummary(user.organizationId, vendorId);
      if (!vendor) {
        return NextResponse.json({ error: "Vendor not found" }, { status: 404 });
      }
      const ledger = await repo.getVendorLedger(user.organizationId, vendorId, dateFrom, dateTo);
      const safeVendorSlug = vendor.name.toLowerCase().replace(/[^a-z0-9]+/g, "-");

      await repo.recordAuditEvent(
        user,
        "export",
        "vendor_statement",
        vendorId,
        null,
        { format, dateFrom, dateTo },
        `Exported ${format.toUpperCase()} vendor statement for ${vendor.name}`
      );

      if (format === "pdf") {
        const pdf = await generateVendorStatementPdf({
          vendor,
          entries: ledger.entries,
          openingCarryForwardPaisa: ledger.openingCarryForwardPaisa,
          closingBalancePaisa: ledger.closingBalancePaisa,
          debitLabel: org.preferences.debitLabel,
          creditLabel: org.preferences.creditLabel,
          dateFrom,
          dateTo,
          exportedBy: user.name,
          isDemo: vendor.isDemo || isDemoMode(),
        });
        return new NextResponse(new Uint8Array(pdf), {
          headers: {
            "Content-Type": "application/pdf",
            "Content-Disposition": `attachment; filename="RCG-Statement-${safeVendorSlug}${rangeTag}-${stamp}.pdf"`,
            "Cache-Control": "private, no-store",
            "X-Content-Type-Options": "nosniff",
          },
        });
      }

      if (format === "csv") {
        const csv = buildCsvDocument(
          [
            `RCG Vendor Statement - ${vendor.name} | Currency: PKR | Timezone: Asia/Karachi | Exported: ${formatDateTimePK(
              new Date().toISOString()
            )}`,
            `Period: ${dateFrom || "Beginning"} to ${dateTo || "Present"} | Closing Balance: ${
              formatVendorBalance(ledger.closingBalancePaisa).fullText
            }`,
          ],
          [
            "Date",
            "Reference",
            "Description",
            `${org.preferences.debitLabel} (PKR)`,
            `${org.preferences.creditLabel} (PKR)`,
            "Running Balance",
            "Entered By",
          ],
          ledger.entries.map((e) => [
            e.entryDate,
            e.referenceCode,
            e.description,
            (e.debitPaisa / 100).toFixed(2),
            (e.creditPaisa / 100).toFixed(2),
            formatVendorBalance(e.runningBalancePaisa).fullText,
            e.enteredByName,
          ])
        );
        return new NextResponse(csv, {
          headers: {
            "Content-Type": "text/csv; charset=utf-8",
            "Content-Disposition": `attachment; filename="RCG-Statement-${safeVendorSlug}${rangeTag}-${stamp}.csv"`,
            "Cache-Control": "private, no-store",
            "X-Content-Type-Options": "nosniff",
          },
        });
      }

      const xlsx = await generateVendorStatementExcelBuffer({
        vendorName: vendor.name,
        vendorCompany: vendor.company,
        vendorPhone: vendor.phone,
        openingCarryForwardPaisa: ledger.openingCarryForwardPaisa,
        closingBalancePaisa: ledger.closingBalancePaisa,
        entries: ledger.entries.map((e) => ({ ...e, vendorName: vendor.name })),
        debitLabel: org.preferences.debitLabel,
        creditLabel: org.preferences.creditLabel,
        dateFrom,
        dateTo,
        exportedBy: user.name,
      });
      return new NextResponse(new Uint8Array(xlsx), {
        headers: {
          "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          "Content-Disposition": `attachment; filename="RCG-Statement-${safeVendorSlug}${rangeTag}-${stamp}.xlsx"`,
          "Cache-Control": "private, no-store",
          "X-Content-Type-Options": "nosniff",
        },
      });
    }

    if (format === "pdf" && (scope === "outstanding" || scope === "aging")) {
      const vendorsRes = await repo.listVendors(user.organizationId, { page: 1, pageSize: 1000 });
      const agingRows = await repo.getAgingReport(user.organizationId, dateTo);
      const pdf = await generateOutstandingAndAgingPdf({
        vendors: vendorsRes.items,
        agingRows,
        exportedBy: user.name,
        isDemo: isDemoMode(),
        asOfDate: dateTo,
      });
      await repo.recordAuditEvent(
        user,
        "export",
        "outstanding_aging_pdf",
        null,
        null,
        { scope, dateFrom, dateTo },
        "Exported Outstanding & Aging PDF report"
      );
      return new NextResponse(new Uint8Array(pdf), {
        headers: {
          "Content-Type": "application/pdf",
          "Content-Disposition": `attachment; filename="RCG-Outstanding-Aging-${stamp}.pdf"`,
          "Cache-Control": "private, no-store",
          "X-Content-Type-Options": "nosniff",
        },
      });
    }

    const dataset = await repo.getAllExportDataset(user.organizationId, {
      vendorId,
      categoryId,
      paymentStatus,
      status,
      method,
      search,
      dateFrom,
      dateTo,
    });
    const vendorNameFilter =
      vendorId && vendorId !== "all"
        ? dataset.vendors[0]?.name || vendorId
        : "All Vendors";

    await repo.recordAuditEvent(
      user,
      "export",
      `export_${scope}_${format}`,
      vendorId || null,
      null,
      { format, scope, vendorId, dateFrom, dateTo },
      `Exported ${scope} data as ${format.toUpperCase()}`
    );

    if (format === "pdf" && scope === "purchases") {
      const pdf = await generatePurchaseRegisterPdf({
        bills: dataset.bills,
        vendorFilterLabel: vendorNameFilter,
        dateFrom,
        dateTo,
        exportedBy: user.name,
        isDemo: isDemoMode(),
      });
      return new NextResponse(new Uint8Array(pdf), {
        headers: {
          "Content-Type": "application/pdf",
          "Content-Disposition": `attachment; filename="RCG-Purchases${rangeTag}-${stamp}.pdf"`,
          "Cache-Control": "private, no-store",
          "X-Content-Type-Options": "nosniff",
        },
      });
    }

    if (format === "pdf" && scope === "payments") {
      const pdf = await generatePaymentRegisterPdf({
        payments: dataset.payments,
        vendorFilterLabel: vendorNameFilter,
        dateFrom,
        dateTo,
        exportedBy: user.name,
        isDemo: isDemoMode(),
      });
      return new NextResponse(new Uint8Array(pdf), {
        headers: {
          "Content-Type": "application/pdf",
          "Content-Disposition": `attachment; filename="RCG-Payments${rangeTag}-${stamp}.pdf"`,
          "Cache-Control": "private, no-store",
          "X-Content-Type-Options": "nosniff",
        },
      });
    }

    if (format === "csv") {
      if (scope === "purchases") {
        const csv = buildCsvDocument(
          [
            `RCG Purchase Register | Currency: PKR | Timezone: Asia/Karachi | Filter: ${vendorNameFilter} (${
              dateFrom || "Start"
            } to ${dateTo || "Present"}) | Exported: ${formatDateTimePK(new Date().toISOString())}`,
          ],
          [
            "Internal Ref",
            "Vendor Bill #",
            "Vendor",
            "Bill Date",
            "Received Date",
            "Mode",
            "Category",
            "Total (PKR)",
            "Paid (PKR)",
            "Remaining (PKR)",
            "Status",
          ],
          dataset.bills.map((b) => [
            b.internalRef,
            b.vendorBillNumber || "",
            b.vendorName || "",
            b.billDate,
            b.receivedDate || "",
            b.mode,
            b.primaryCategoryName || "",
            (b.totalPaisa / 100).toFixed(2),
            (b.allocatedPaisa / 100).toFixed(2),
            (b.remainingPaisa / 100).toFixed(2),
            b.status,
          ])
        );
        return new NextResponse(csv, {
          headers: {
            "Content-Type": "text/csv; charset=utf-8",
            "Content-Disposition": `attachment; filename="RCG-Purchases${rangeTag}-${stamp}.csv"`,
            "Cache-Control": "private, no-store",
            "X-Content-Type-Options": "nosniff",
          },
        });
      }

      if (scope === "payments") {
        const csv = buildCsvDocument(
          [
            `RCG Payment Register | Currency: PKR | Timezone: Asia/Karachi | Filter: ${vendorNameFilter} | Exported: ${formatDateTimePK(
              new Date().toISOString()
            )}`,
          ],
          [
            "Voucher #",
            "Vendor",
            "Date",
            "Method",
            "Reference",
            "Amount (PKR)",
            "Allocated (PKR)",
            "Advance (PKR)",
            "Status",
          ],
          dataset.payments.map((p) => [
            p.voucherNumber,
            p.vendorName || "",
            p.paymentDate,
            p.method,
            p.reference || "",
            (p.amountPaisa / 100).toFixed(2),
            (p.allocatedToBillsPaisa / 100).toFixed(2),
            (p.unallocatedAdvancePaisa / 100).toFixed(2),
            p.status,
          ])
        );
        return new NextResponse(csv, {
          headers: {
            "Content-Type": "text/csv; charset=utf-8",
            "Content-Disposition": `attachment; filename="RCG-Payments${rangeTag}-${stamp}.csv"`,
            "Cache-Control": "private, no-store",
            "X-Content-Type-Options": "nosniff",
          },
        });
      }

      if (scope === "aging") {
        const agingRows = await repo.getAgingReport(user.organizationId, dateTo);
        const csv = buildCsvDocument(
          [
            `RCG Unpaid Bills Aging | Currency: PKR | As Of: ${dateTo || stamp} | Exported: ${formatDateTimePK(
              new Date().toISOString()
            )}`,
          ],
          ["Bucket", "Bill Ref", "Vendor Bill #", "Vendor", "Bill Date", "Age (Days)", "Total (PKR)", "Paid (PKR)", "Remaining (PKR)"],
          agingRows.map((a) => [
            `${a.bucket}d`,
            a.internalRef,
            a.vendorBillNumber || "",
            a.vendorName,
            a.billDate,
            a.ageDays,
            (a.totalPaisa / 100).toFixed(2),
            (a.allocatedPaisa / 100).toFixed(2),
            (a.remainingPaisa / 100).toFixed(2),
          ])
        );
        return new NextResponse(csv, {
          headers: {
            "Content-Type": "text/csv; charset=utf-8",
            "Content-Disposition": `attachment; filename="RCG-Aging-${dateTo || stamp}.csv"`,
            "Cache-Control": "private, no-store",
            "X-Content-Type-Options": "nosniff",
          },
        });
      }

      if (scope === "outstanding") {
        const sorted = [...dataset.vendors].sort((a, b) => b.currentBalancePaisa - a.currentBalancePaisa);
        const csv = buildCsvDocument(
          [
            `RCG Vendor Outstanding | Currency: PKR | Timezone: Asia/Karachi | Exported: ${formatDateTimePK(
              new Date().toISOString()
            )}`,
          ],
          ["Vendor", "Categories", "Opening (PKR)", "Purchases (PKR)", "Payments (PKR)", "Balance"],
          sorted.map((v) => [
            v.name,
            v.categories.map((c) => c.name).join("; "),
            (v.openingBalancePaisa / 100).toFixed(2),
            (v.totalPurchasesPaisa / 100).toFixed(2),
            (v.totalPaymentsPaisa / 100).toFixed(2),
            formatVendorBalance(v.currentBalancePaisa).fullText,
          ])
        );
        return new NextResponse(csv, {
          headers: {
            "Content-Type": "text/csv; charset=utf-8",
            "Content-Disposition": `attachment; filename="RCG-Vendor-Outstanding-${stamp}.csv"`,
            "Cache-Control": "private, no-store",
            "X-Content-Type-Options": "nosniff",
          },
        });
      }

      // Default CSV = Full Ledger Transactions
      const csv = buildCsvDocument(
        [
          `RCG Central Ledger | Currency: PKR | Timezone: Asia/Karachi | Filter: ${vendorNameFilter} | Exported: ${formatDateTimePK(
            new Date().toISOString()
          )}`,
        ],
        [
          "Vendor",
          "Date",
          "Ref",
          "Type",
          "Description",
          `${org.preferences.debitLabel} (PKR)`,
          `${org.preferences.creditLabel} (PKR)`,
          "Running Balance",
          "Entered By",
        ],
        dataset.ledgerEntries.map((l) => [
          l.vendorName,
          l.entryDate,
          l.referenceCode,
          l.entryType,
          l.description,
          (l.debitPaisa / 100).toFixed(2),
          (l.creditPaisa / 100).toFixed(2),
          formatVendorBalance(l.runningBalancePaisa).fullText,
          l.enteredByName,
        ])
      );
      return new NextResponse(csv, {
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": `attachment; filename="RCG-Ledger${rangeTag}-${stamp}.csv"`,
          "Cache-Control": "private, no-store",
          "X-Content-Type-Options": "nosniff",
        },
      });
    }

    // Default XLSX multi-sheet workbook ("Export All Data")
    const xlsxBuf = await generateMultiSheetWorkbookBuffer(dataset, {
      exportedBy: user.name,
      dateFrom,
      dateTo,
      vendorNameFilter,
    });
    return new NextResponse(new Uint8Array(xlsxBuf), {
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="RCG-Khata-Export-All${rangeTag}-${stamp}.xlsx"`,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (err) {
    return handleApiError(err);
  }
}

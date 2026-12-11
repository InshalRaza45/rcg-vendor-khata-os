"use client";

import React, { useCallback, useState } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  Download,
  Edit3,
  FilePlus2,
  FileSpreadsheet,
  FileText,
  Loader2,
  Scale,
  Wallet,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input, Label, Select } from "@/components/ui/input";
import { useToast } from "@/components/ui/toast";
import { VendorFormDialog } from "@/components/vendors/vendor-form-dialog";
import { PurchaseBillDialog } from "@/components/purchases/purchase-bill-dialog";
import { BillDetailDialog } from "@/components/purchases/bill-detail-dialog";
import { PaymentDialog } from "@/components/payments/payment-dialog";
import { PaymentDetailDialog } from "@/components/payments/payment-detail-dialog";
import { formatDatePK, formatDateTimePK, formatPKRAbs, formatVendorBalance, todayDatePK } from "@/lib/format";
import type {
  AttachmentRecord,
  LedgerEntry,
  OpeningBalance,
  Organization,
  Payment,
  PurchaseBill,
  SessionUser,
  VendorCategory,
  VendorSummary,
} from "@/types/domain";

interface VendorProfileClientProps {
  user: SessionUser;
  organization: Organization;
  categories: VendorCategory[];
  allVendors: VendorSummary[];
  initialVendor: VendorSummary;
  initialOpeningBalance: OpeningBalance | null;
  initialLedger: {
    openingCarryForwardPaisa: number;
    closingBalancePaisa: number;
    entries: LedgerEntry[];
  };
  initialBills: PurchaseBill[];
  initialPayments: Payment[];
  initialDocuments: AttachmentRecord[];
}

type TabKey = "overview" | "ledger" | "purchases" | "payments" | "documents" | "activity";

export function VendorProfileClient({
  user,
  organization,
  categories,
  allVendors,
  initialVendor,
  initialOpeningBalance,
  initialLedger,
  initialBills,
  initialPayments,
  initialDocuments,
}: VendorProfileClientProps) {
  const { toast } = useToast();
  const [vendor, setVendor] = useState<VendorSummary>(initialVendor);
  const [openingBalance, setOpeningBalance] = useState<OpeningBalance | null>(initialOpeningBalance);
  const [ledger, setLedger] = useState(initialLedger);
  const [bills, setBills] = useState<PurchaseBill[]>(initialBills);
  const [payments, setPayments] = useState<Payment[]>(initialPayments);
  const [documents, setDocuments] = useState<AttachmentRecord[]>(initialDocuments);
  const [tab, setTab] = useState<TabKey>("ledger");

  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [ledgerSearch, setLedgerSearch] = useState("");
  const [billSearch, setBillSearch] = useState("");
  const [billSettlementFilter, setBillSettlementFilter] = useState<"all" | "unpaid" | "partial" | "paid" | "voided">("all");
  const [paymentSearch, setPaymentSearch] = useState("");
  const [paymentMethodFilter, setPaymentMethodFilter] = useState("all");
  const [loading, setLoading] = useState(false);

  const [editOpen, setEditOpen] = useState(false);
  const [obModalOpen, setObModalOpen] = useState(false);
  const [billModalOpen, setBillModalOpen] = useState(false);
  const [paymentModalOpen, setPaymentModalOpen] = useState(false);
  const [inspectBillId, setInspectBillId] = useState<string | null>(null);
  const [inspectPaymentId, setInspectPaymentId] = useState<string | null>(null);

  // Opening Balance form state
  const [obAmount, setObAmount] = useState(
    initialOpeningBalance ? (initialOpeningBalance.amountPaisa / 100).toFixed(2) : ""
  );
  const [obType, setObType] = useState<"payable" | "advance">(
    initialOpeningBalance?.balanceType || "payable"
  );
  const [obDate, setObDate] = useState(
    initialOpeningBalance?.effectiveDate || todayDatePK()
  );
  const [obNote, setObNote] = useState(initialOpeningBalance?.note || "");
  const [obReason, setObReason] = useState("");
  const [obSaving, setObSaving] = useState(false);

  const refreshProfile = useCallback(
    async (from = dateFrom, to = dateTo) => {
      setLoading(true);
      try {
        const lqs = new URLSearchParams();
        if (from) lqs.set("dateFrom", from);
        if (to) lqs.set("dateTo", to);

        const [vRes, lRes, bRes, pRes] = await Promise.all([
          fetch(`/api/vendors/${encodeURIComponent(vendor.id)}`),
          fetch(`/api/vendors/${encodeURIComponent(vendor.id)}/ledger?${lqs.toString()}`),
          fetch(`/api/bills?vendorId=${encodeURIComponent(vendor.id)}&pageSize=100`),
          fetch(`/api/payments?vendorId=${encodeURIComponent(vendor.id)}&pageSize=100`),
        ]);
        if (vRes.ok) {
          const vd = await vRes.json();
          setVendor(vd.vendor);
          setOpeningBalance(vd.openingBalance);
          setDocuments(vd.documents || []);
        }
        if (lRes.ok) {
          const ld = await lRes.json();
          setLedger({
            openingCarryForwardPaisa: ld.openingCarryForwardPaisa,
            closingBalancePaisa: ld.closingBalancePaisa,
            entries: ld.entries,
          });
        }
        if (bRes.ok) {
          const bd = await bRes.json();
          setBills(bd.items || []);
        }
        if (pRes.ok) {
          const pd = await pRes.json();
          setPayments(pd.items || []);
        }
      } finally {
        setLoading(false);
      }
    },
    [vendor.id, dateFrom, dateTo]
  );

  async function handleSaveOpeningBalance(e: React.FormEvent) {
    e.preventDefault();
    setObSaving(true);
    try {
      const res = await fetch(`/api/vendors/${encodeURIComponent(vendor.id)}/opening-balance`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          amount: Number(obAmount || 0),
          balanceType: obType,
          effectiveDate: obDate,
          note: obNote,
          reason: obReason || "Opening balance entry",
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast({ variant: "error", title: "Failed", description: data.error });
        setObSaving(false);
        return;
      }
      toast({ variant: "success", title: "Opening balance updated" });
      setObModalOpen(false);
      await refreshProfile();
    } finally {
      setObSaving(false);
    }
  }

  function exportStatement(format: "pdf" | "xlsx" | "csv") {
    const qs = new URLSearchParams({
      format,
      scope: "statement",
      vendorId: vendor.id,
    });
    if (dateFrom) qs.set("dateFrom", dateFrom);
    if (dateTo) qs.set("dateTo", dateTo);
    window.open(`/api/exports?${qs.toString()}`, "_blank", "noopener,noreferrer");
  }

  async function openDocument(attachmentId: string) {
    const res = await fetch(`/api/attachments/${encodeURIComponent(attachmentId)}/signed-url`);
    const d = await res.json();
    if (res.ok && d.signedUrl) {
      window.open(d.signedUrl, "_blank", "noopener,noreferrer");
    }
  }

  const currentBalanceFmt = formatVendorBalance(vendor.currentBalancePaisa);
  const openingFmt = formatVendorBalance(vendor.openingBalancePaisa);

  const filteredLedgerEntries = ledger.entries.filter((e) => {
    if (!ledgerSearch.trim()) return true;
    const q = ledgerSearch.toLowerCase();
    return (
      e.referenceCode.toLowerCase().includes(q) ||
      e.description.toLowerCase().includes(q) ||
      e.enteredByName.toLowerCase().includes(q)
    );
  });

  const canExport = user.role === "admin" || user.canExport;

  return (
    <div className="space-y-5">
      {/* Header Banner */}
      <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
          <div>
            <Link
              href="/vendors"
              className="mb-2 inline-flex items-center gap-1 text-xs font-medium text-slate-500 hover:text-blue-700"
            >
              <ArrowLeft className="h-3.5 w-3.5" /> Back to Vendors Directory
            </Link>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-xl font-bold text-slate-900">{vendor.name}</h2>
              <Badge variant={vendor.status === "active" ? "success" : "default"}>
                {vendor.status}
              </Badge>
              {vendor.isDemo ? <Badge variant="warning">DEMO DATA</Badge> : null}
              {vendor.categories.map((c) => (
                <Badge key={c.id} variant="primary">
                  {c.name}
                </Badge>
              ))}
            </div>
            <div className="mt-1 text-xs text-slate-600">
              {vendor.company || "No company"} • Phone: {vendor.phone || "—"} •{" "}
              {vendor.address || "No address"}
            </div>
          </div>

          <div className="flex flex-col items-start gap-3 lg:items-end">
            <div className="rounded-xl border border-slate-200 bg-slate-50 px-4 py-2.5 text-left lg:text-right">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                Current Khata Balance ({currentBalanceFmt.badgeLabel})
              </div>
              <div
                className={`text-2xl font-bold tabular-nums ${
                  currentBalanceFmt.direction === "advance"
                    ? "text-emerald-700"
                    : currentBalanceFmt.direction === "payable"
                    ? "text-slate-900"
                    : "text-slate-500"
                }`}
              >
                {currentBalanceFmt.amountFormatted}
              </div>
              {currentBalanceFmt.direction === "advance" ? (
                <div className="text-[11px] font-medium text-emerald-700">
                  Vendor holds advance/credit in RCG&apos;s favour
                </div>
              ) : null}
            </div>

            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="outline" onClick={() => setEditOpen(true)}>
                <Edit3 className="h-3.5 w-3.5" /> Edit Vendor
              </Button>
              <Button size="sm" variant="outline" onClick={() => setObModalOpen(true)}>
                <Scale className="h-3.5 w-3.5" /> Opening Balance
              </Button>
              <Button size="sm" onClick={() => setBillModalOpen(true)}>
                <FilePlus2 className="h-3.5 w-3.5" /> Record Bill
              </Button>
              <Button
                size="sm"
                variant="secondary"
                className="border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100"
                onClick={() => setPaymentModalOpen(true)}
              >
                <Wallet className="h-3.5 w-3.5" /> Record Payment
              </Button>
            </div>
          </div>
        </div>

        {/* Profile Tabs */}
        <div className="mt-5 flex flex-wrap gap-1 border-t border-slate-200 pt-3">
          {(
            [
              { key: "overview", label: "Overview" },
              { key: "ledger", label: `Khata Ledger (${ledger.entries.length})` },
              { key: "purchases", label: `Purchases (${bills.length})` },
              { key: "payments", label: `Payments (${payments.length})` },
              { key: "documents", label: `Documents (${documents.length})` },
              { key: "activity", label: "Activity" },
            ] as const
          ).map((t) => (
            <button
              key={t.key}
              type="button"
              onClick={() => setTab(t.key)}
              className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                tab === t.key
                  ? "bg-blue-700 text-white"
                  : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {/* Tab Content */}
      {tab === "overview" ? (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <Card>
            <CardHeader>
              <CardDescription>Opening Balance</CardDescription>
              <CardTitle className="text-xl tabular-nums">{openingFmt.fullText}</CardTitle>
            </CardHeader>
            <CardContent className="text-xs text-slate-500">
              {openingBalance
                ? `Effective ${formatDatePK(openingBalance.effectiveDate)} • ${openingBalance.note || "No note"}`
                : "No opening balance entered"}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardDescription>Lifetime Purchases</CardDescription>
              <CardTitle className="text-xl tabular-nums">
                {formatPKRAbs(vendor.totalPurchasesPaisa)}
              </CardTitle>
            </CardHeader>
            <CardContent className="text-xs text-slate-500">
              Unpaid Bills: {vendor.unpaidBillsCount} ({formatPKRAbs(vendor.unpaidBillsTotalPaisa)})
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardDescription>Lifetime Payments</CardDescription>
              <CardTitle className="text-xl tabular-nums text-emerald-700">
                {formatPKRAbs(vendor.totalPaymentsPaisa)}
              </CardTitle>
            </CardHeader>
            <CardContent className="text-xs text-slate-500">
              Unallocated Advance: {formatPKRAbs(vendor.unallocatedAdvancePaisa)}
            </CardContent>
          </Card>

          <Card className="sm:col-span-2 lg:col-span-3">
            <CardHeader>
              <CardTitle>Account Summary &amp; Notes</CardTitle>
            </CardHeader>
            <CardContent className="space-y-2 text-xs text-slate-600">
              <div>
                <strong>Latest Transaction Date:</strong>{" "}
                {formatDatePK(vendor.latestTransactionDate)}
              </div>
              <div>
                <strong>Current Payable / Advance:</strong> {currentBalanceFmt.fullText}
              </div>
              <div>
                <strong>Notes:</strong> {vendor.notes || "None"}
              </div>
            </CardContent>
          </Card>
        </div>
      ) : null}

      {tab === "ledger" ? (
        <Card>
          <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <CardTitle>Vendor Khata Running Ledger</CardTitle>
              <CardDescription>
                Click any transaction row to inspect its source Purchase Bill or Payment Voucher.
              </CardDescription>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Input
                type="search"
                placeholder="Search ledger..."
                className="h-8 w-44 text-xs"
                value={ledgerSearch}
                onChange={(e) => setLedgerSearch(e.target.value)}
              />
              <Input
                type="date"
                className="h-8 w-34 text-xs"
                value={dateFrom}
                onChange={(e) => setDateFrom(e.target.value)}
              />
              <span className="text-xs text-slate-400">to</span>
              <Input
                type="date"
                className="h-8 w-34 text-xs"
                value={dateTo}
                onChange={(e) => setDateTo(e.target.value)}
              />
              <Button
                size="sm"
                variant="secondary"
                onClick={() => refreshProfile(dateFrom, dateTo)}
                disabled={loading}
              >
                {loading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : "Filter"}
              </Button>
              {dateFrom || dateTo || ledgerSearch ? (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    setDateFrom("");
                    setDateTo("");
                    setLedgerSearch("");
                    refreshProfile("", "");
                  }}
                >
                  Clear
                </Button>
              ) : null}
              {canExport ? (
                <div className="flex gap-1 border-l border-slate-200 pl-2">
                  <Button size="sm" variant="outline" onClick={() => exportStatement("pdf")}>
                    <FileText className="h-3.5 w-3.5" /> PDF
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => exportStatement("xlsx")}>
                    <FileSpreadsheet className="h-3.5 w-3.5" /> Excel
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => exportStatement("csv")}>
                    <Download className="h-3.5 w-3.5" /> CSV
                  </Button>
                </div>
              ) : null}
            </div>
          </CardHeader>

          <CardContent className="p-0">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-y border-slate-200 bg-slate-50 text-slate-700">
                  <tr>
                    <th className="px-4 py-2.5 font-semibold">Date</th>
                    <th className="px-4 py-2.5 font-semibold">Transaction / Ref</th>
                    <th className="px-4 py-2.5 font-semibold">Description</th>
                    <th className="px-4 py-2.5 text-right font-semibold">
                      {organization.preferences.debitLabel}
                    </th>
                    <th className="px-4 py-2.5 text-right font-semibold">
                      {organization.preferences.creditLabel}
                    </th>
                    <th className="px-4 py-2.5 text-right font-semibold">Running Balance</th>
                    <th className="px-4 py-2.5 font-semibold">Entered By</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {dateFrom ? (
                    <tr className="bg-slate-50/70 italic text-slate-600">
                      <td className="px-4 py-2.5">{formatDatePK(dateFrom)}</td>
                      <td className="px-4 py-2.5">CARRY-FWD</td>
                      <td className="px-4 py-2.5">Balance brought forward before period</td>
                      <td className="px-4 py-2.5 text-right">—</td>
                      <td className="px-4 py-2.5 text-right">—</td>
                      <td className="px-4 py-2.5 text-right font-semibold tabular-nums">
                        {formatVendorBalance(ledger.openingCarryForwardPaisa).shortLabel}
                      </td>
                      <td className="px-4 py-2.5">System</td>
                    </tr>
                  ) : null}

                  {filteredLedgerEntries.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="px-4 py-8 text-center text-slate-400">
                        No ledger entries in selected period.
                      </td>
                    </tr>
                  ) : (
                    filteredLedgerEntries.map((row) => {
                      const bal = formatVendorBalance(row.runningBalancePaisa);
                      const clickable =
                        row.sourceType === "purchase_bill" || row.sourceType === "payment";
                      return (
                        <tr
                          key={row.id}
                          onClick={() => {
                            if (row.sourceType === "purchase_bill") {
                              setInspectBillId(row.sourceId);
                            } else if (row.sourceType === "payment") {
                              setInspectPaymentId(row.sourceId);
                            }
                          }}
                          className={`${
                            clickable ? "cursor-pointer hover:bg-blue-50/40" : ""
                          } ${row.entryType === "reversal" ? "bg-rose-50/40" : ""}`}
                        >
                          <td className="whitespace-nowrap px-4 py-2.5 text-slate-600">
                            {formatDatePK(row.entryDate)}
                          </td>
                          <td className="whitespace-nowrap px-4 py-2.5 font-semibold text-blue-700">
                            {row.referenceCode}
                          </td>
                          <td className="max-w-md px-4 py-2.5 text-slate-800">{row.description}</td>
                          <td className="whitespace-nowrap px-4 py-2.5 text-right font-medium tabular-nums text-slate-900">
                            {row.debitPaisa > 0 ? formatPKRAbs(row.debitPaisa) : "—"}
                          </td>
                          <td className="whitespace-nowrap px-4 py-2.5 text-right font-medium tabular-nums text-emerald-700">
                            {row.creditPaisa > 0 ? formatPKRAbs(row.creditPaisa) : "—"}
                          </td>
                          <td className="whitespace-nowrap px-4 py-2.5 text-right font-bold tabular-nums">
                            <span
                              className={
                                bal.direction === "advance"
                                  ? "text-emerald-700"
                                  : bal.direction === "payable"
                                  ? "text-slate-900"
                                  : "text-slate-500"
                              }
                            >
                              {bal.shortLabel}
                            </span>
                          </td>
                          <td className="whitespace-nowrap px-4 py-2.5 text-[11px] text-slate-500">
                            {row.enteredByName}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>
      ) : null}

      {tab === "purchases" ? (
        <Card className="overflow-hidden">
          <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 bg-slate-50/70 px-4 py-3">
            <Input
              type="search"
              placeholder="Search ref, vendor bill #..."
              className="h-8 w-52 bg-white text-xs"
              value={billSearch}
              onChange={(e) => setBillSearch(e.target.value)}
            />
            <Select
              aria-label="Filter vendor bills"
              className="h-8 w-36 bg-white text-xs"
              value={billSettlementFilter}
              onChange={(e) =>
                setBillSettlementFilter(e.target.value as typeof billSettlementFilter)
              }
            >
              <option value="all">All Bills</option>
              <option value="unpaid">Unpaid</option>
              <option value="partial">Partial</option>
              <option value="paid">Paid</option>
              <option value="voided">Voided</option>
            </Select>
            {billSearch || billSettlementFilter !== "all" ? (
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  setBillSearch("");
                  setBillSettlementFilter("all");
                }}
              >
                Clear
              </Button>
            ) : null}
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-50 text-slate-700">
                <tr>
                  <th className="px-4 py-2.5 font-semibold">Internal Ref</th>
                  <th className="px-4 py-2.5 font-semibold">Vendor Bill #</th>
                  <th className="px-4 py-2.5 font-semibold">Bill Date</th>
                  <th className="px-4 py-2.5 font-semibold">Mode / Category</th>
                  <th className="px-4 py-2.5 text-right font-semibold">Total</th>
                  <th className="px-4 py-2.5 text-right font-semibold">Paid</th>
                  <th className="px-4 py-2.5 text-right font-semibold">Remaining</th>
                  <th className="px-4 py-2.5 font-semibold">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {(() => {
                  const filteredVendorBills = bills.filter((b) => {
                    if (billSettlementFilter === "voided" && b.status !== "voided") return false;
                    if (billSettlementFilter === "unpaid" && (b.status !== "posted" || b.allocatedPaisa > 0)) return false;
                    if (billSettlementFilter === "partial" && (b.status !== "posted" || b.allocatedPaisa === 0 || b.remainingPaisa === 0)) return false;
                    if (billSettlementFilter === "paid" && (b.status !== "posted" || b.remainingPaisa > 0)) return false;
                    if (billSearch.trim()) {
                      const q = billSearch.trim().toLowerCase();
                      return (
                        b.internalRef.toLowerCase().includes(q) ||
                        (b.vendorBillNumber || "").toLowerCase().includes(q) ||
                        (b.notes || "").toLowerCase().includes(q)
                      );
                    }
                    return true;
                  });
                  return filteredVendorBills.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="px-4 py-8 text-center text-slate-400">
                        {bills.length === 0
                          ? "No purchase bills recorded for this vendor."
                          : "No purchase bills match your filters."}
                      </td>
                    </tr>
                  ) : (
                    filteredVendorBills.map((b) => (
                      <tr
                        key={b.id}
                        onClick={() => setInspectBillId(b.id)}
                        className="cursor-pointer hover:bg-slate-50"
                      >
                        <td className="px-4 py-2.5 font-semibold text-blue-700">{b.internalRef}</td>
                        <td className="px-4 py-2.5">{b.vendorBillNumber || "—"}</td>
                        <td className="px-4 py-2.5 text-slate-600">{formatDatePK(b.billDate)}</td>
                        <td className="px-4 py-2.5">
                          <span className="capitalize">{b.mode}</span> • {b.primaryCategoryName || "—"}
                        </td>
                        <td className="px-4 py-2.5 text-right font-semibold tabular-nums">
                          {formatPKRAbs(b.totalPaisa)}
                        </td>
                        <td className="px-4 py-2.5 text-right tabular-nums text-emerald-700">
                          {formatPKRAbs(b.allocatedPaisa)}
                        </td>
                        <td className="px-4 py-2.5 text-right font-semibold tabular-nums">
                          {formatPKRAbs(b.remainingPaisa)}
                        </td>
                        <td className="px-4 py-2.5">
                          <Badge variant={b.status === "voided" ? "danger" : "success"}>
                            {b.status}
                          </Badge>
                        </td>
                      </tr>
                    ))
                  );
                })()}
              </tbody>
            </table>
          </div>
        </Card>
      ) : null}

      {tab === "payments" ? (
        <Card className="overflow-hidden">
          <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 bg-slate-50/70 px-4 py-3">
            <Input
              type="search"
              placeholder="Search voucher #, ref..."
              className="h-8 w-52 bg-white text-xs"
              value={paymentSearch}
              onChange={(e) => setPaymentSearch(e.target.value)}
            />
            <Select
              aria-label="Filter vendor payments by method"
              className="h-8 w-40 bg-white text-xs"
              value={paymentMethodFilter}
              onChange={(e) => setPaymentMethodFilter(e.target.value)}
            >
              <option value="all">All Methods</option>
              <option value="Cash">Cash</option>
              <option value="Bank Transfer">Bank Transfer</option>
              <option value="Cheque">Cheque</option>
              <option value="Online/Other">Online/Other</option>
            </Select>
            {paymentSearch || paymentMethodFilter !== "all" ? (
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  setPaymentSearch("");
                  setPaymentMethodFilter("all");
                }}
              >
                Clear
              </Button>
            ) : null}
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-50 text-slate-700">
                <tr>
                  <th className="px-4 py-2.5 font-semibold">Voucher #</th>
                  <th className="px-4 py-2.5 font-semibold">Date</th>
                  <th className="px-4 py-2.5 font-semibold">Method &amp; Ref</th>
                  <th className="px-4 py-2.5 text-right font-semibold">Amount</th>
                  <th className="px-4 py-2.5 text-right font-semibold">Allocated</th>
                  <th className="px-4 py-2.5 text-right font-semibold">Advance</th>
                  <th className="px-4 py-2.5 font-semibold">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {(() => {
                  const filteredVendorPayments = payments.filter((p) => {
                    if (paymentMethodFilter !== "all" && p.method !== paymentMethodFilter) return false;
                    if (paymentSearch.trim()) {
                      const q = paymentSearch.trim().toLowerCase();
                      return (
                        p.voucherNumber.toLowerCase().includes(q) ||
                        (p.reference || "").toLowerCase().includes(q) ||
                        (p.notes || "").toLowerCase().includes(q)
                      );
                    }
                    return true;
                  });
                  return filteredVendorPayments.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="px-4 py-8 text-center text-slate-400">
                        {payments.length === 0
                          ? "No payments recorded for this vendor."
                          : "No payments match your filters."}
                      </td>
                    </tr>
                  ) : (
                    filteredVendorPayments.map((p) => (
                      <tr
                        key={p.id}
                        onClick={() => setInspectPaymentId(p.id)}
                        className="cursor-pointer hover:bg-slate-50"
                      >
                        <td className="px-4 py-2.5 font-semibold text-emerald-700">
                          {p.voucherNumber}
                        </td>
                        <td className="px-4 py-2.5 text-slate-600">{formatDatePK(p.paymentDate)}</td>
                        <td className="px-4 py-2.5">
                          {p.method}
                          {p.reference ? ` (${p.reference})` : ""}
                        </td>
                        <td className="px-4 py-2.5 text-right font-semibold tabular-nums">
                          {formatPKRAbs(p.amountPaisa)}
                        </td>
                        <td className="px-4 py-2.5 text-right tabular-nums">
                          {formatPKRAbs(p.allocatedToBillsPaisa)}
                        </td>
                        <td className="px-4 py-2.5 text-right tabular-nums text-emerald-700">
                          {formatPKRAbs(p.unallocatedAdvancePaisa)}
                        </td>
                        <td className="px-4 py-2.5">
                          <Badge variant={p.status === "voided" ? "danger" : "success"}>
                            {p.status}
                          </Badge>
                        </td>
                      </tr>
                    ))
                  );
                })()}
              </tbody>
            </table>
          </div>
        </Card>
      ) : null}

      {tab === "documents" ? (
        <Card>
          <CardHeader>
            <CardTitle>Private Vendor Documents &amp; Bill Attachments</CardTitle>
            <CardDescription>
              Files are stored privately and accessed exclusively via short-lived signed links.
            </CardDescription>
          </CardHeader>
          <CardContent>
            {documents.length === 0 ? (
              <p className="py-6 text-center text-xs text-slate-400">
                No attachments uploaded for this vendor&apos;s bills or receipts yet.
              </p>
            ) : (
              <div className="divide-y divide-slate-200 text-xs">
                {documents.map((doc) => (
                  <div key={doc.id} className="flex items-center justify-between py-2.5">
                    <div>
                      <div className="font-medium text-slate-900">{doc.fileName}</div>
                      <div className="text-[11px] text-slate-500">
                        {doc.entityType} • {(doc.sizeBytes / 1024).toFixed(1)} KB •{" "}
                        {formatDateTimePK(doc.createdAt)}
                      </div>
                    </div>
                    <Button size="sm" variant="outline" onClick={() => openDocument(doc.id)}>
                      <Download className="h-3.5 w-3.5" /> Signed Download
                    </Button>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      ) : null}

      {tab === "activity" ? (
        <Card>
          <CardHeader>
            <CardTitle>Vendor Transaction History Timeline</CardTitle>
            <CardDescription>Chronological posted &amp; reversed ledger trail</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="space-y-3 text-xs">
              {ledger.entries
                .slice()
                .reverse()
                .map((e) => (
                  <div
                    key={e.id}
                    className="flex items-start justify-between rounded-lg border border-slate-100 bg-slate-50 p-3"
                  >
                    <div>
                      <div className="font-semibold text-slate-900">
                        {e.referenceCode} ({e.entryType.replace("_", " ")})
                      </div>
                      <div className="text-slate-600">{e.description}</div>
                      <div className="mt-1 text-[11px] text-slate-400">
                        {formatDatePK(e.entryDate)} • Entered by {e.enteredByName}
                      </div>
                    </div>
                    <div className="text-right font-bold tabular-nums">
                      {e.debitPaisa > 0 ? `+${formatPKRAbs(e.debitPaisa)}` : `-${formatPKRAbs(e.creditPaisa)}`}
                    </div>
                  </div>
                ))}
            </div>
          </CardContent>
        </Card>
      ) : null}

      {/* Opening Balance Dialog */}
      <Dialog open={obModalOpen} onOpenChange={setObModalOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Set / Adjust Opening Balance</DialogTitle>
            <DialogDescription>
              Updating an existing opening balance appends an auditable adjustment entry to the ledger.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleSaveOpeningBalance} className="space-y-3">
            <div>
              <Label htmlFor="ob-m-amt">Amount (PKR)</Label>
              <Input
                id="ob-m-amt"
                type="number"
                step="0.01"
                min="0"
                required
                value={obAmount}
                onChange={(e) => setObAmount(e.target.value)}
              />
            </div>
            <div>
              <Label htmlFor="ob-m-type">Balance Type</Label>
              <Select
                id="ob-m-type"
                value={obType}
                onChange={(e) => setObType(e.target.value as "payable" | "advance")}
              >
                <option value="payable">Payable to Vendor</option>
                <option value="advance">Vendor Advance / Credit</option>
              </Select>
            </div>
            <div>
              <Label htmlFor="ob-m-date">Effective Date</Label>
              <Input
                id="ob-m-date"
                type="date"
                required
                value={obDate}
                onChange={(e) => setObDate(e.target.value)}
              />
            </div>
            <div>
              <Label htmlFor="ob-m-note">Note</Label>
              <Input
                id="ob-m-note"
                placeholder="Register page reference"
                value={obNote}
                onChange={(e) => setObNote(e.target.value)}
              />
            </div>
            {openingBalance ? (
              <div>
                <Label htmlFor="ob-m-reason">Adjustment Reason *</Label>
                <Input
                  id="ob-m-reason"
                  required
                  placeholder="Why is opening balance being adjusted?"
                  value={obReason}
                  onChange={(e) => setObReason(e.target.value)}
                />
              </div>
            ) : null}
            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="outline" onClick={() => setObModalOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={obSaving}>
                {obSaving ? "Saving..." : "Save Opening Balance"}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      {/* Shared Modals */}
      <VendorFormDialog
        open={editOpen}
        onOpenChange={setEditOpen}
        categories={categories}
        allowMultipleCategories={organization.preferences.allowMultipleCategoriesPerVendor}
        initialVendor={vendor}
        onSaved={() => refreshProfile()}
      />

      <PurchaseBillDialog
        open={billModalOpen}
        onOpenChange={setBillModalOpen}
        vendors={allVendors}
        categories={categories}
        defaultVendorId={vendor.id}
        enablePurchaseOrders={organization.preferences.enablePurchaseOrders}
        requireVendorBillNumber={organization.preferences.requireVendorBillNumber}
        onSaved={() => refreshProfile()}
      />

      <PaymentDialog
        open={paymentModalOpen}
        onOpenChange={setPaymentModalOpen}
        vendors={allVendors}
        defaultVendorId={vendor.id}
        autoAllocateOldestFirst={organization.preferences.autoAllocateOldestFirst}
        onSaved={() => refreshProfile()}
      />

      <BillDetailDialog
        billId={inspectBillId}
        open={Boolean(inspectBillId)}
        onOpenChange={(o) => {
          if (!o) setInspectBillId(null);
        }}
        onVoided={() => refreshProfile()}
      />

      <PaymentDetailDialog
        paymentId={inspectPaymentId}
        open={Boolean(inspectPaymentId)}
        onOpenChange={(o) => {
          if (!o) setInspectPaymentId(null);
        }}
        onVoided={() => refreshProfile()}
        onUpdated={() => refreshProfile()}
      />
    </div>
  );
}

"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ChevronLeft, ChevronRight, Download, FileText, Printer, RotateCcw, Search, Wallet } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input, Select } from "@/components/ui/input";
import { PaymentDialog } from "@/components/payments/payment-dialog";
import { PaymentDetailDialog } from "@/components/payments/payment-detail-dialog";
import { formatDatePK, formatPKRAbs } from "@/lib/format";
import type { Organization, Payment, VendorSummary } from "@/types/domain";

interface PaymentsRegisterClientProps {
  initialPayments: Payment[];
  initialTotal: number;
  vendors: VendorSummary[];
  organization: Organization;
  initialInspectPaymentId?: string | null;
}

export function PaymentsRegisterClient({
  initialPayments,
  initialTotal,
  vendors,
  organization,
  initialInspectPaymentId,
}: PaymentsRegisterClientProps) {
  const [payments, setPayments] = useState<Payment[]>(initialPayments);
  const [total, setTotal] = useState(initialTotal);
  const [page, setPage] = useState(1);
  const pageSize = 25;

  const [search, setSearch] = useState("");
  const [vendorId, setVendorId] = useState("all");
  const [method, setMethod] = useState("all");
  const [paymentStatus, setPaymentStatus] = useState<"all" | "posted" | "voided">("all");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [loading, setLoading] = useState(false);

  const [createOpen, setCreateOpen] = useState(false);
  const [inspectPaymentId, setInspectPaymentId] = useState<string | null>(
    initialInspectPaymentId || null
  );
  const reqSeqRef = useRef(0);
  const searchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (searchTimerRef.current) clearTimeout(searchTimerRef.current);
    };
  }, []);

  const fetchPayments = useCallback(
    async (opts?: {
      page?: number;
      search?: string;
      vendorId?: string;
      method?: string;
      status?: string;
      dateFrom?: string;
      dateTo?: string;
    }) => {
      const reqId = ++reqSeqRef.current;
      setLoading(true);
      try {
        const p = opts?.page ?? page;
        const qs = new URLSearchParams({
          page: String(p),
          pageSize: String(pageSize),
          search: opts?.search ?? search,
          vendorId: opts?.vendorId ?? vendorId,
          method: opts?.method ?? method,
          status: opts?.status ?? paymentStatus,
        });
        const df = opts?.dateFrom ?? dateFrom;
        const dt = opts?.dateTo ?? dateTo;
        if (df) qs.set("dateFrom", df);
        if (dt) qs.set("dateTo", dt);
        const res = await fetch(`/api/payments?${qs.toString()}`);
        if (res.ok && reqId === reqSeqRef.current) {
          const d = await res.json();
          setPayments(d.items || []);
          setTotal(d.total || 0);
          setPage(d.page || 1);
        }
      } finally {
        if (reqId === reqSeqRef.current) setLoading(false);
      }
    },
    [page, search, vendorId, method, paymentStatus, dateFrom, dateTo]
  );

  const hasActiveFilters =
    search.trim().length > 0 ||
    vendorId !== "all" ||
    method !== "all" ||
    paymentStatus !== "all" ||
    Boolean(dateFrom) ||
    Boolean(dateTo);

  function clearFilters() {
    if (searchTimerRef.current) clearTimeout(searchTimerRef.current);
    setSearch("");
    setVendorId("all");
    setMethod("all");
    setPaymentStatus("all");
    setDateFrom("");
    setDateTo("");
    fetchPayments({
      page: 1,
      search: "",
      vendorId: "all",
      method: "all",
      status: "all",
      dateFrom: "",
      dateTo: "",
    });
  }

  function buildExportQuery(format: "pdf" | "csv") {
    const qs = new URLSearchParams({ format, scope: "payments" });
    if (vendorId !== "all") qs.set("vendorId", vendorId);
    if (method !== "all") qs.set("method", method);
    if (paymentStatus !== "all") qs.set("status", paymentStatus);
    if (search.trim()) qs.set("search", search.trim());
    if (dateFrom) qs.set("dateFrom", dateFrom);
    if (dateTo) qs.set("dateTo", dateTo);
    return qs.toString();
  }

  const totalPages = Math.max(1, Math.ceil(total / pageSize));

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-xs lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-1 flex-wrap items-center gap-2">
          <div className="relative w-full sm:w-56">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
            <Input
              placeholder="Search voucher #, ref, vendor..."
              className="pl-9"
              value={search}
              onChange={(e) => {
                const val = e.target.value;
                setSearch(val);
                if (searchTimerRef.current) clearTimeout(searchTimerRef.current);
                searchTimerRef.current = setTimeout(() => {
                  fetchPayments({ page: 1, search: val });
                }, 180);
              }}
            />
          </div>
          <Select
            aria-label="Filter payments by vendor"
            className="w-44"
            value={vendorId}
            onChange={(e) => {
              setVendorId(e.target.value);
              fetchPayments({ page: 1, vendorId: e.target.value });
            }}
          >
            <option value="all">All Vendors</option>
            {vendors.map((v) => (
              <option key={v.id} value={v.id}>
                {v.name}
              </option>
            ))}
          </Select>
          <Select
            aria-label="Filter by payment method"
            className="w-40"
            value={method}
            onChange={(e) => {
              setMethod(e.target.value);
              fetchPayments({ page: 1, method: e.target.value });
            }}
          >
            <option value="all">All Methods</option>
            <option value="Cash">Cash</option>
            <option value="Bank Transfer">Bank Transfer</option>
            <option value="Cheque">Cheque</option>
            <option value="Online/Other">Online/Other</option>
          </Select>
          <Select
            aria-label="Filter by payment status"
            className="w-32"
            value={paymentStatus}
            onChange={(e) => {
              const val = e.target.value as "all" | "posted" | "voided";
              setPaymentStatus(val);
              fetchPayments({ page: 1, status: val });
            }}
          >
            <option value="all">All Status</option>
            <option value="posted">Posted</option>
            <option value="voided">Voided</option>
          </Select>
          <Input
            aria-label="Payment date from"
            type="date"
            className="w-34 text-xs"
            value={dateFrom}
            onChange={(e) => {
              setDateFrom(e.target.value);
              fetchPayments({ page: 1, dateFrom: e.target.value });
            }}
          />
          <Input
            aria-label="Payment date to"
            type="date"
            className="w-34 text-xs"
            value={dateTo}
            onChange={(e) => {
              setDateTo(e.target.value);
              fetchPayments({ page: 1, dateTo: e.target.value });
            }}
          />
          {hasActiveFilters ? (
            <Button type="button" size="sm" variant="ghost" onClick={clearFilters}>
              <RotateCcw className="h-3.5 w-3.5" /> Clear
            </Button>
          ) : null}
        </div>

        <div className="flex flex-wrap gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => window.open(`/api/exports?${buildExportQuery("pdf")}`, "_blank")}
          >
            <FileText className="h-4 w-4" /> PDF
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => window.open(`/api/exports?${buildExportQuery("csv")}`, "_blank")}
          >
            <Download className="h-4 w-4" /> CSV
          </Button>
          <Button
            className="bg-emerald-700 hover:bg-emerald-800"
            onClick={() => setCreateOpen(true)}
          >
            <Wallet className="h-4 w-4" /> Record Payment
          </Button>
        </div>
      </div>

      <Card className="overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 bg-slate-50 text-slate-700">
              <tr>
                <th className="px-4 py-3 font-semibold">Voucher #</th>
                <th className="px-4 py-3 font-semibold">Vendor</th>
                <th className="px-4 py-3 font-semibold">Date</th>
                <th className="px-4 py-3 font-semibold">Method &amp; Ref</th>
                <th className="px-4 py-3 text-right font-semibold">Amount</th>
                <th className="px-4 py-3 text-right font-semibold">Allocated</th>
                <th className="px-4 py-3 text-right font-semibold">Advance</th>
                <th className="px-4 py-3 font-semibold">Voucher</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 bg-white">
              {loading ? (
                <tr>
                  <td colSpan={8} className="px-4 py-10 text-center text-slate-400">
                    Loading payments...
                  </td>
                </tr>
              ) : payments.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-4 py-10 text-center text-slate-400">
                    No payments match your filters.
                  </td>
                </tr>
              ) : (
                payments.map((p) => (
                  <tr
                    key={p.id}
                    onClick={() => setInspectPaymentId(p.id)}
                    className={`cursor-pointer hover:bg-slate-50 ${
                      p.status === "voided" ? "bg-rose-50/30 opacity-75" : ""
                    }`}
                  >
                    <td className="px-4 py-3 font-semibold text-emerald-700">
                      {p.voucherNumber}
                      {p.isDemo ? (
                        <Badge variant="warning" className="ml-1.5 text-[9px]">
                          DEMO
                        </Badge>
                      ) : null}
                      {p.status === "voided" ? (
                        <Badge variant="danger" className="ml-1.5 text-[9px]">
                          VOID
                        </Badge>
                      ) : null}
                    </td>
                    <td className="px-4 py-3">
                      <Link
                        href={`/vendors/${p.vendorId}`}
                        onClick={(e) => e.stopPropagation()}
                        className="font-medium text-slate-900 hover:text-blue-700 hover:underline"
                      >
                        {p.vendorName}
                      </Link>
                    </td>
                    <td className="px-4 py-3 text-slate-600">{formatDatePK(p.paymentDate)}</td>
                    <td className="px-4 py-3 text-slate-600">
                      {p.method}
                      {p.reference ? ` • ${p.reference}` : ""}
                    </td>
                    <td className="px-4 py-3 text-right font-bold tabular-nums text-slate-900">
                      {formatPKRAbs(p.amountPaisa)}
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums text-slate-700">
                      {formatPKRAbs(p.allocatedToBillsPaisa)}
                    </td>
                    <td className="px-4 py-3 text-right font-medium tabular-nums text-emerald-700">
                      {p.unallocatedAdvancePaisa > 0
                        ? formatPKRAbs(p.unallocatedAdvancePaisa)
                        : "—"}
                    </td>
                    <td className="px-4 py-3">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          window.open(
                            `/api/payments/${encodeURIComponent(p.id)}/voucher`,
                            "_blank",
                            "noopener,noreferrer"
                          );
                        }}
                        className="inline-flex items-center gap-1 rounded border border-slate-200 px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
                      >
                        <Printer className="h-3 w-3" /> PDF
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        <div className="flex items-center justify-between border-t border-slate-200 bg-slate-50 px-4 py-2.5 text-xs text-slate-600">
          <div>
            Showing {payments.length} of {total} payment(s)
          </div>
          <div className="flex items-center gap-2">
            <Button
              size="sm"
              variant="outline"
              disabled={page <= 1}
              onClick={() => fetchPayments({ page: page - 1 })}
            >
              <ChevronLeft className="h-3.5 w-3.5" /> Prev
            </Button>
            <span>
              Page {page} of {totalPages}
            </span>
            <Button
              size="sm"
              variant="outline"
              disabled={page >= totalPages}
              onClick={() => fetchPayments({ page: page + 1 })}
            >
              Next <ChevronRight className="h-3.5 w-3.5" />
            </Button>
          </div>
        </div>
      </Card>

      <PaymentDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        vendors={vendors}
        autoAllocateOldestFirst={organization.preferences.autoAllocateOldestFirst}
        onSaved={() => fetchPayments({ page: 1 })}
      />

      <PaymentDetailDialog
        paymentId={inspectPaymentId}
        open={Boolean(inspectPaymentId)}
        onOpenChange={(o) => {
          if (!o) setInspectPaymentId(null);
        }}
        onVoided={() => fetchPayments()}
        onUpdated={() => fetchPayments()}
      />
    </div>
  );
}

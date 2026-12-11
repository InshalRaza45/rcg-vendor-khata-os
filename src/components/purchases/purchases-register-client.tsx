"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ChevronLeft, ChevronRight, Download, FilePlus2, FileText, RotateCcw, Search } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input, Select } from "@/components/ui/input";
import { PurchaseBillDialog } from "@/components/purchases/purchase-bill-dialog";
import { BillDetailDialog } from "@/components/purchases/bill-detail-dialog";
import { formatDatePK, formatPKRAbs } from "@/lib/format";
import type { Organization, PurchaseBill, VendorCategory, VendorSummary } from "@/types/domain";

interface PurchasesRegisterClientProps {
  initialBills: PurchaseBill[];
  initialTotal: number;
  vendors: VendorSummary[];
  categories: VendorCategory[];
  organization: Organization;
  initialInspectBillId?: string | null;
}

export function PurchasesRegisterClient({
  initialBills,
  initialTotal,
  vendors,
  categories,
  organization,
  initialInspectBillId,
}: PurchasesRegisterClientProps) {
  const [bills, setBills] = useState<PurchaseBill[]>(initialBills);
  const [total, setTotal] = useState(initialTotal);
  const [page, setPage] = useState(1);
  const pageSize = 25;

  const [search, setSearch] = useState("");
  const [vendorId, setVendorId] = useState("all");
  const [categoryId, setCategoryId] = useState("all");
  const [paymentStatus, setPaymentStatus] = useState<"all" | "unpaid" | "partial" | "paid">("all");
  const [billStatus, setBillStatus] = useState<"all" | "posted" | "voided">("all");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [loading, setLoading] = useState(false);

  const [createOpen, setCreateOpen] = useState(false);
  const [inspectBillId, setInspectBillId] = useState<string | null>(initialInspectBillId || null);
  const reqSeqRef = useRef(0);
  const searchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (searchTimerRef.current) clearTimeout(searchTimerRef.current);
    };
  }, []);

  const fetchBills = useCallback(
    async (opts?: {
      page?: number;
      search?: string;
      vendorId?: string;
      categoryId?: string;
      paymentStatus?: string;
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
          categoryId: opts?.categoryId ?? categoryId,
          paymentStatus: opts?.paymentStatus ?? paymentStatus,
          status: opts?.status ?? billStatus,
        });
        const df = opts?.dateFrom ?? dateFrom;
        const dt = opts?.dateTo ?? dateTo;
        if (df) qs.set("dateFrom", df);
        if (dt) qs.set("dateTo", dt);
        const res = await fetch(`/api/bills?${qs.toString()}`);
        if (res.ok && reqId === reqSeqRef.current) {
          const d = await res.json();
          setBills(d.items || []);
          setTotal(d.total || 0);
          setPage(d.page || 1);
        }
      } finally {
        if (reqId === reqSeqRef.current) setLoading(false);
      }
    },
    [page, search, vendorId, categoryId, paymentStatus, billStatus, dateFrom, dateTo]
  );

  const hasActiveFilters =
    search.trim().length > 0 ||
    vendorId !== "all" ||
    categoryId !== "all" ||
    paymentStatus !== "all" ||
    billStatus !== "all" ||
    Boolean(dateFrom) ||
    Boolean(dateTo);

  function clearFilters() {
    if (searchTimerRef.current) clearTimeout(searchTimerRef.current);
    setSearch("");
    setVendorId("all");
    setCategoryId("all");
    setPaymentStatus("all");
    setBillStatus("all");
    setDateFrom("");
    setDateTo("");
    fetchBills({
      page: 1,
      search: "",
      vendorId: "all",
      categoryId: "all",
      paymentStatus: "all",
      status: "all",
      dateFrom: "",
      dateTo: "",
    });
  }

  function buildExportQuery(format: "pdf" | "csv") {
    const qs = new URLSearchParams({ format, scope: "purchases" });
    if (vendorId !== "all") qs.set("vendorId", vendorId);
    if (categoryId !== "all") qs.set("categoryId", categoryId);
    if (paymentStatus !== "all") qs.set("paymentStatus", paymentStatus);
    if (billStatus !== "all") qs.set("status", billStatus);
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
              placeholder="Search ref, bill #, vendor..."
              className="pl-9"
              value={search}
              onChange={(e) => {
                const val = e.target.value;
                setSearch(val);
                if (searchTimerRef.current) clearTimeout(searchTimerRef.current);
                searchTimerRef.current = setTimeout(() => {
                  fetchBills({ page: 1, search: val });
                }, 180);
              }}
            />
          </div>
          <Select
            aria-label="Filter by vendor"
            className="w-44"
            value={vendorId}
            onChange={(e) => {
              setVendorId(e.target.value);
              fetchBills({ page: 1, vendorId: e.target.value });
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
            aria-label="Filter by category"
            className="w-36"
            value={categoryId}
            onChange={(e) => {
              setCategoryId(e.target.value);
              fetchBills({ page: 1, categoryId: e.target.value });
            }}
          >
            <option value="all">All Categories</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </Select>
          <Select
            aria-label="Filter by settlement status"
            className="w-36"
            value={paymentStatus}
            onChange={(e) => {
              const val = e.target.value as "all" | "unpaid" | "partial" | "paid";
              setPaymentStatus(val);
              fetchBills({ page: 1, paymentStatus: val });
            }}
          >
            <option value="all">All Settlement</option>
            <option value="unpaid">Unpaid</option>
            <option value="partial">Partially Paid</option>
            <option value="paid">Fully Paid</option>
          </Select>
          <Select
            aria-label="Filter by record status"
            className="w-32"
            value={billStatus}
            onChange={(e) => {
              const val = e.target.value as "all" | "posted" | "voided";
              setBillStatus(val);
              fetchBills({ page: 1, status: val });
            }}
          >
            <option value="all">All Status</option>
            <option value="posted">Posted</option>
            <option value="voided">Voided</option>
          </Select>
          <Input
            aria-label="Bill date from"
            type="date"
            className="w-34 text-xs"
            value={dateFrom}
            onChange={(e) => {
              setDateFrom(e.target.value);
              fetchBills({ page: 1, dateFrom: e.target.value });
            }}
          />
          <Input
            aria-label="Bill date to"
            type="date"
            className="w-34 text-xs"
            value={dateTo}
            onChange={(e) => {
              setDateTo(e.target.value);
              fetchBills({ page: 1, dateTo: e.target.value });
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
          <Button onClick={() => setCreateOpen(true)}>
            <FilePlus2 className="h-4 w-4" /> Record Purchase Bill
          </Button>
        </div>
      </div>

      <Card className="overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 bg-slate-50 text-slate-700">
              <tr>
                <th className="px-4 py-3 font-semibold">Internal Ref</th>
                <th className="px-4 py-3 font-semibold">Vendor</th>
                <th className="px-4 py-3 font-semibold">Vendor Bill #</th>
                <th className="px-4 py-3 font-semibold">Bill Date</th>
                <th className="px-4 py-3 font-semibold">Mode / Category</th>
                <th className="px-4 py-3 text-right font-semibold">Total</th>
                <th className="px-4 py-3 text-right font-semibold">Paid</th>
                <th className="px-4 py-3 text-right font-semibold">Remaining</th>
                <th className="px-4 py-3 font-semibold">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 bg-white">
              {loading ? (
                <tr>
                  <td colSpan={9} className="px-4 py-10 text-center text-slate-400">
                    Loading purchase bills...
                  </td>
                </tr>
              ) : bills.length === 0 ? (
                <tr>
                  <td colSpan={9} className="px-4 py-10 text-center text-slate-400">
                    No purchase bills match your filters.
                  </td>
                </tr>
              ) : (
                bills.map((b) => (
                  <tr
                    key={b.id}
                    onClick={() => setInspectBillId(b.id)}
                    className={`cursor-pointer hover:bg-slate-50 ${
                      b.status === "voided" ? "bg-rose-50/30 opacity-75" : ""
                    }`}
                  >
                    <td className="px-4 py-3 font-semibold text-blue-700">
                      {b.internalRef}
                      {b.isDemo ? (
                        <Badge variant="warning" className="ml-1.5 text-[9px]">
                          DEMO
                        </Badge>
                      ) : null}
                    </td>
                    <td className="px-4 py-3">
                      <Link
                        href={`/vendors/${b.vendorId}`}
                        onClick={(e) => e.stopPropagation()}
                        className="font-medium text-slate-900 hover:text-blue-700 hover:underline"
                      >
                        {b.vendorName}
                      </Link>
                    </td>
                    <td className="px-4 py-3 text-slate-600">{b.vendorBillNumber || "—"}</td>
                    <td className="px-4 py-3 text-slate-600">{formatDatePK(b.billDate)}</td>
                    <td className="px-4 py-3 text-slate-600">
                      <span className="capitalize">{b.mode}</span> • {b.primaryCategoryName || "—"}
                    </td>
                    <td className="px-4 py-3 text-right font-semibold tabular-nums text-slate-900">
                      {formatPKRAbs(b.totalPaisa)}
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums text-emerald-700">
                      {formatPKRAbs(b.allocatedPaisa)}
                    </td>
                    <td className="px-4 py-3 text-right font-semibold tabular-nums">
                      {formatPKRAbs(b.remainingPaisa)}
                    </td>
                    <td className="px-4 py-3">
                      {b.status === "voided" ? (
                        <Badge variant="danger">Voided</Badge>
                      ) : b.remainingPaisa === 0 ? (
                        <Badge variant="success">Paid</Badge>
                      ) : b.allocatedPaisa > 0 ? (
                        <Badge variant="warning">Partial</Badge>
                      ) : (
                        <Badge variant="default">Unpaid</Badge>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        <div className="flex items-center justify-between border-t border-slate-200 bg-slate-50 px-4 py-2.5 text-xs text-slate-600">
          <div>
            Showing {bills.length} of {total} purchase bill(s)
          </div>
          <div className="flex items-center gap-2">
            <Button
              size="sm"
              variant="outline"
              disabled={page <= 1}
              onClick={() => fetchBills({ page: page - 1 })}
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
              onClick={() => fetchBills({ page: page + 1 })}
            >
              Next <ChevronRight className="h-3.5 w-3.5" />
            </Button>
          </div>
        </div>
      </Card>

      <PurchaseBillDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        vendors={vendors}
        categories={categories}
        enablePurchaseOrders={organization.preferences.enablePurchaseOrders}
        requireVendorBillNumber={organization.preferences.requireVendorBillNumber}
        onSaved={() => fetchBills({ page: 1 })}
      />

      <BillDetailDialog
        billId={inspectBillId}
        open={Boolean(inspectBillId)}
        onOpenChange={(o) => {
          if (!o) setInspectBillId(null);
        }}
        onVoided={() => fetchBills()}
      />
    </div>
  );
}

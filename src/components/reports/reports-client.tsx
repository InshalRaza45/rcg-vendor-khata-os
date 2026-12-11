"use client";

import React, { useCallback, useState } from "react";
import Link from "next/link";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { Download, FileSpreadsheet, FileText, Loader2 } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input, Label, Select } from "@/components/ui/input";
import { formatDatePK, formatPKRAbs, formatVendorBalance, todayDatePK } from "@/lib/format";
import type { AgingReportRow } from "@/lib/db/repository";
import type {
  DashboardStats,
  LedgerEntry,
  Organization,
  SessionUser,
  VendorSummary,
} from "@/types/domain";

const COLORS = ["#1d4ed8", "#0f766e", "#b45309", "#6d28d9", "#be123c", "#475569"];

interface ReportsClientProps {
  user: SessionUser;
  organization: Organization;
  initialVendors: VendorSummary[];
  initialAging: AgingReportRow[];
  initialStats: DashboardStats;
  initialTab?: string;
}

export function ReportsClient({
  user,
  organization,
  initialVendors,
  initialAging,
  initialStats,
  initialTab,
}: ReportsClientProps) {
  const [tab, setTab] = useState<
    "outstanding" | "aging" | "analytics" | "statement"
  >(
    initialTab === "aging"
      ? "aging"
      : initialTab === "analytics"
      ? "analytics"
      : initialTab === "statement"
      ? "statement"
      : "outstanding"
  );

  const [vendors] = useState<VendorSummary[]>(
    [...initialVendors].sort((a, b) => b.currentBalancePaisa - a.currentBalancePaisa)
  );
  const [agingRows, setAgingRows] = useState<AgingReportRow[]>(initialAging);
  const [asOfDate, setAsOfDate] = useState(todayDatePK());

  const [stats, setStats] = useState<DashboardStats>(initialStats);
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");

  const [stmtVendorId, setStmtVendorId] = useState(vendors[0]?.id || "");
  const [stmtFrom, setStmtFrom] = useState("");
  const [stmtTo, setStmtTo] = useState("");
  const [stmtLedger, setStmtLedger] = useState<{
    openingCarryForwardPaisa: number;
    closingBalancePaisa: number;
    entries: LedgerEntry[];
  } | null>(null);
  const [loading, setLoading] = useState(false);

  const canExport = user.role === "admin" || user.canExport;

  const loadAging = useCallback(async (refDate: string) => {
    setLoading(true);
    try {
      const res = await fetch(`/api/reports/aging?asOfDate=${encodeURIComponent(refDate)}`);
      if (res.ok) {
        const d = await res.json();
        setAgingRows(d.rows || []);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  const loadAnalytics = useCallback(async (from: string, to: string) => {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (from) qs.set("dateFrom", from);
      if (to) qs.set("dateTo", to);
      const res = await fetch(`/api/dashboard?${qs.toString()}`);
      if (res.ok) {
        const d = await res.json();
        setStats(d.stats);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  const loadStatement = useCallback(async (vId: string, from: string, to: string) => {
    if (!vId) return;
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (from) qs.set("dateFrom", from);
      if (to) qs.set("dateTo", to);
      const res = await fetch(`/api/vendors/${encodeURIComponent(vId)}/ledger?${qs.toString()}`);
      if (res.ok) {
        const d = await res.json();
        setStmtLedger({
          openingCarryForwardPaisa: d.openingCarryForwardPaisa,
          closingBalancePaisa: d.closingBalancePaisa,
          entries: d.entries || [],
        });
      }
    } finally {
      setLoading(false);
    }
  }, []);

  return (
    <div className="space-y-5">
      {/* Tabs */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-3 shadow-xs">
        <div className="flex flex-wrap gap-1.5">
          {[
            { id: "outstanding", label: "Vendor Outstanding" },
            { id: "aging", label: "Aging Report" },
            { id: "analytics", label: "Category & Monthly Analytics" },
            { id: "statement", label: "Vendor Statement" },
          ].map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => {
                setTab(t.id as typeof tab);
                if (t.id === "statement" && !stmtLedger && stmtVendorId) {
                  loadStatement(stmtVendorId, stmtFrom, stmtTo);
                }
              }}
              className={`rounded-lg px-3.5 py-2 text-xs font-semibold transition ${
                tab === t.id
                  ? "bg-blue-700 text-white"
                  : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {user.role === "admin" ? (
          <Link
            href="/activity-log"
            className="text-xs font-medium text-blue-700 hover:underline"
          >
            View Audit Report →
          </Link>
        ) : null}
      </div>

      {/* 1. Vendor Outstanding */}
      {tab === "outstanding" ? (
        <Card>
          <CardHeader className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <CardTitle>Vendor Outstanding Balances (Sorted Highest Payable First)</CardTitle>
              <CardDescription>
                Positive payable balances and clearly separated Vendor Advances in PKR
              </CardDescription>
            </div>
            {canExport ? (
              <div className="flex gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => window.open("/api/exports?format=csv&scope=outstanding", "_blank")}
                >
                  <Download className="h-3.5 w-3.5" /> CSV
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => window.open("/api/exports?format=pdf&scope=outstanding", "_blank")}
                >
                  <FileText className="h-3.5 w-3.5" /> PDF
                </Button>
              </div>
            ) : null}
          </CardHeader>
          <CardContent className="p-0">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-y border-slate-200 bg-slate-50 text-slate-700">
                  <tr>
                    <th className="px-4 py-2.5 font-semibold">Vendor</th>
                    <th className="px-4 py-2.5 font-semibold">Categories</th>
                    <th className="px-4 py-2.5 text-right font-semibold">Opening</th>
                    <th className="px-4 py-2.5 text-right font-semibold">Total Purchases</th>
                    <th className="px-4 py-2.5 text-right font-semibold">Total Payments</th>
                    <th className="px-4 py-2.5 text-right font-semibold">Current Balance</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {vendors.map((v) => {
                    const bal = formatVendorBalance(v.currentBalancePaisa);
                    return (
                      <tr key={v.id} className="hover:bg-slate-50">
                        <td className="px-4 py-2.5 font-semibold">
                          <Link href={`/vendors/${v.id}`} className="text-blue-700 hover:underline">
                            {v.name}
                          </Link>
                        </td>
                        <td className="px-4 py-2.5 text-slate-600">
                          {v.categories.map((c) => c.name).join(", ")}
                        </td>
                        <td className="px-4 py-2.5 text-right tabular-nums">
                          {formatVendorBalance(v.openingBalancePaisa).shortLabel}
                        </td>
                        <td className="px-4 py-2.5 text-right tabular-nums">
                          {formatPKRAbs(v.totalPurchasesPaisa)}
                        </td>
                        <td className="px-4 py-2.5 text-right tabular-nums text-emerald-700">
                          {formatPKRAbs(v.totalPaymentsPaisa)}
                        </td>
                        <td className="px-4 py-2.5 text-right font-bold tabular-nums">
                          <span
                            className={
                              bal.direction === "advance"
                                ? "text-emerald-700"
                                : bal.direction === "payable"
                                ? "text-slate-900"
                                : "text-slate-400"
                            }
                          >
                            {bal.fullText}
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>
      ) : null}

      {/* 2. Aging Report */}
      {tab === "aging" ? (
        <Card>
          <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <CardTitle>Unpaid Bills Aging Report</CardTitle>
              <CardDescription>
                Thresholds: {organization.preferences.agingThresholds.join(" / ")} days from bill date
              </CardDescription>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Label className="mb-0">As Of Date:</Label>
              <Input
                type="date"
                className="h-8 w-36 text-xs"
                value={asOfDate}
                onChange={(e) => setAsOfDate(e.target.value)}
              />
              <Button size="sm" variant="secondary" onClick={() => loadAging(asOfDate)} disabled={loading}>
                {loading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : "Refresh"}
              </Button>
              {canExport ? (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() =>
                    window.open(
                      `/api/exports?format=pdf&scope=aging&dateTo=${encodeURIComponent(asOfDate)}`,
                      "_blank"
                    )
                  }
                >
                  <FileText className="h-3.5 w-3.5" /> PDF
                </Button>
              ) : null}
            </div>
          </CardHeader>
          <CardContent className="p-0">
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-y border-slate-200 bg-slate-50 text-slate-700">
                  <tr>
                    <th className="px-4 py-2.5 font-semibold">Bucket</th>
                    <th className="px-4 py-2.5 font-semibold">Bill Ref</th>
                    <th className="px-4 py-2.5 font-semibold">Vendor</th>
                    <th className="px-4 py-2.5 font-semibold">Bill Date</th>
                    <th className="px-4 py-2.5 text-right font-semibold">Age (Days)</th>
                    <th className="px-4 py-2.5 text-right font-semibold">Original</th>
                    <th className="px-4 py-2.5 text-right font-semibold">Paid</th>
                    <th className="px-4 py-2.5 text-right font-semibold">Remaining</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {agingRows.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="px-4 py-8 text-center text-slate-400">
                        No unpaid bills as of {formatDatePK(asOfDate)}.
                      </td>
                    </tr>
                  ) : (
                    agingRows.map((r) => (
                      <tr key={r.billId} className="hover:bg-slate-50">
                        <td className="px-4 py-2.5">
                          <Badge
                            variant={
                              r.bucket === "90+"
                                ? "danger"
                                : r.bucket === "61-90"
                                ? "warning"
                                : "default"
                            }
                          >
                            {r.bucket} days
                          </Badge>
                        </td>
                        <td className="px-4 py-2.5 font-semibold text-blue-700">{r.internalRef}</td>
                        <td className="px-4 py-2.5">
                          <Link href={`/vendors/${r.vendorId}`} className="hover:underline">
                            {r.vendorName}
                          </Link>
                        </td>
                        <td className="px-4 py-2.5 text-slate-600">{formatDatePK(r.billDate)}</td>
                        <td className="px-4 py-2.5 text-right tabular-nums">{r.ageDays}d</td>
                        <td className="px-4 py-2.5 text-right tabular-nums">
                          {formatPKRAbs(r.totalPaisa)}
                        </td>
                        <td className="px-4 py-2.5 text-right tabular-nums text-emerald-700">
                          {formatPKRAbs(r.allocatedPaisa)}
                        </td>
                        <td className="px-4 py-2.5 text-right font-bold tabular-nums">
                          {formatPKRAbs(r.remainingPaisa)}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>
      ) : null}

      {/* 3. Category & Monthly Analytics */}
      {tab === "analytics" ? (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 bg-white p-4">
            <Label className="mb-0">Date Range:</Label>
            <Input
              type="date"
              className="h-8 w-36 text-xs"
              value={dateFrom}
              onChange={(e) => setDateFrom(e.target.value)}
            />
            <span className="text-xs text-slate-400">to</span>
            <Input
              type="date"
              className="h-8 w-36 text-xs"
              value={dateTo}
              onChange={(e) => setDateTo(e.target.value)}
            />
            <Button
              size="sm"
              variant="secondary"
              onClick={() => loadAnalytics(dateFrom, dateTo)}
              disabled={loading}
            >
              Apply Filter
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                setDateFrom("");
                setDateTo("");
                loadAnalytics("", "");
              }}
            >
              All Time
            </Button>
          </div>

          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle>Category-Wise Spend (PKR)</CardTitle>
                <CardDescription>
                  Compare spending across Fabric, Thread, Buttons, Embroidery, Badges &amp; Other
                </CardDescription>
              </CardHeader>
              <CardContent className="h-72">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={stats.categoryBreakdown.map((c) => ({
                      name: c.categoryName,
                      Amount: Math.round(c.totalPaisa / 100),
                    }))}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                    <XAxis dataKey="name" tick={{ fontSize: 11 }} />
                    <YAxis
                      tick={{ fontSize: 11 }}
                      tickFormatter={(v) => `${Math.round(Number(v) / 1000)}k`}
                    />
                    <Tooltip
                      formatter={(v) => [`Rs. ${Number(v).toLocaleString("en-PK")}`, "Purchases"]}
                    />
                    <Bar dataKey="Amount" radius={[4, 4, 0, 0]}>
                      {stats.categoryBreakdown.map((_, idx) => (
                        <Cell key={idx} fill={COLORS[idx % COLORS.length]} />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle>Monthly Purchases vs Cash/Bank Payments</CardTitle>
                <CardDescription>Accrual bills vs payments recorded by month</CardDescription>
              </CardHeader>
              <CardContent className="h-72">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={stats.monthlyTrend.map((m) => ({
                      name: m.label,
                      Purchases: Math.round(m.purchasesPaisa / 100),
                      Payments: Math.round(m.paymentsPaisa / 100),
                    }))}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                    <XAxis dataKey="name" tick={{ fontSize: 11 }} />
                    <YAxis
                      tick={{ fontSize: 11 }}
                      tickFormatter={(v) => `${Math.round(Number(v) / 1000)}k`}
                    />
                    <Tooltip formatter={(v) => [`Rs. ${Number(v).toLocaleString("en-PK")}`, ""]} />
                    <Legend wrapperStyle={{ fontSize: 12 }} />
                    <Bar dataKey="Purchases" fill="#1d4ed8" radius={[4, 4, 0, 0]} />
                    <Bar dataKey="Payments" fill="#059669" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </CardContent>
            </Card>
          </div>
        </div>
      ) : null}

      {/* 4. Vendor Statement */}
      {tab === "statement" ? (
        <Card>
          <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
            <div className="flex flex-wrap items-end gap-2">
              <div>
                <Label>Select Vendor</Label>
                <Select
                  className="w-56"
                  value={stmtVendorId}
                  onChange={(e) => {
                    setStmtVendorId(e.target.value);
                    loadStatement(e.target.value, stmtFrom, stmtTo);
                  }}
                >
                  {vendors.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.name}
                    </option>
                  ))}
                </Select>
              </div>
              <div>
                <Label>From</Label>
                <Input
                  type="date"
                  className="w-36"
                  value={stmtFrom}
                  onChange={(e) => setStmtFrom(e.target.value)}
                />
              </div>
              <div>
                <Label>To</Label>
                <Input
                  type="date"
                  className="w-36"
                  value={stmtTo}
                  onChange={(e) => setStmtTo(e.target.value)}
                />
              </div>
              <Button
                variant="secondary"
                onClick={() => loadStatement(stmtVendorId, stmtFrom, stmtTo)}
              >
                Load Statement
              </Button>
              {stmtFrom || stmtTo ? (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    setStmtFrom("");
                    setStmtTo("");
                    loadStatement(stmtVendorId, "", "");
                  }}
                >
                  Clear Dates
                </Button>
              ) : null}
            </div>

            {canExport && stmtVendorId ? (
              <div className="flex gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    const qs = new URLSearchParams({
                      format: "pdf",
                      scope: "statement",
                      vendorId: stmtVendorId,
                    });
                    if (stmtFrom) qs.set("dateFrom", stmtFrom);
                    if (stmtTo) qs.set("dateTo", stmtTo);
                    window.open(`/api/exports?${qs.toString()}`, "_blank");
                  }}
                >
                  <FileText className="h-3.5 w-3.5" /> Printable PDF
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    const qs = new URLSearchParams({
                      format: "xlsx",
                      scope: "statement",
                      vendorId: stmtVendorId,
                    });
                    if (stmtFrom) qs.set("dateFrom", stmtFrom);
                    if (stmtTo) qs.set("dateTo", stmtTo);
                    window.open(`/api/exports?${qs.toString()}`, "_blank");
                  }}
                >
                  <FileSpreadsheet className="h-3.5 w-3.5" /> Excel
                </Button>
              </div>
            ) : null}
          </CardHeader>
          <CardContent>
            {stmtLedger ? (
              <div className="space-y-3">
                <div className="flex flex-wrap gap-6 rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs">
                  <div>
                    Opening / Carry-Forward:{" "}
                    <strong>
                      {formatVendorBalance(stmtLedger.openingCarryForwardPaisa).fullText}
                    </strong>
                  </div>
                  <div>
                    Closing Balance:{" "}
                    <strong>
                      {formatVendorBalance(stmtLedger.closingBalancePaisa).fullText}
                    </strong>
                  </div>
                </div>

                <div className="overflow-x-auto rounded-lg border border-slate-200">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-50 text-slate-700">
                      <tr>
                        <th className="px-3 py-2 font-semibold">Date</th>
                        <th className="px-3 py-2 font-semibold">Ref</th>
                        <th className="px-3 py-2 font-semibold">Description</th>
                        <th className="px-3 py-2 text-right font-semibold">
                          {organization.preferences.debitLabel}
                        </th>
                        <th className="px-3 py-2 text-right font-semibold">
                          {organization.preferences.creditLabel}
                        </th>
                        <th className="px-3 py-2 text-right font-semibold">Running Balance</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      {stmtLedger.entries.map((e) => (
                        <tr key={e.id}>
                          <td className="px-3 py-2">{formatDatePK(e.entryDate)}</td>
                          <td className="px-3 py-2 font-medium text-blue-700">{e.referenceCode}</td>
                          <td className="px-3 py-2">{e.description}</td>
                          <td className="px-3 py-2 text-right tabular-nums">
                            {e.debitPaisa > 0 ? formatPKRAbs(e.debitPaisa) : "—"}
                          </td>
                          <td className="px-3 py-2 text-right tabular-nums text-emerald-700">
                            {e.creditPaisa > 0 ? formatPKRAbs(e.creditPaisa) : "—"}
                          </td>
                          <td className="px-3 py-2 text-right font-semibold tabular-nums">
                            {formatVendorBalance(e.runningBalancePaisa).shortLabel}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            ) : (
              <div className="py-8 text-center text-xs text-slate-400">
                Select a vendor and click Load Statement.
              </div>
            )}
          </CardContent>
        </Card>
      ) : null}
    </div>
  );
}

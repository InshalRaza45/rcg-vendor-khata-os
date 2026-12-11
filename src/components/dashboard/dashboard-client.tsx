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
import {
  AlertCircle,
  ArrowUpRight,
  Calendar,
  FilePlus2,
  Loader2,
  UserPlus,
  Users,
  Wallet,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { VendorFormDialog } from "@/components/vendors/vendor-form-dialog";
import { PurchaseBillDialog } from "@/components/purchases/purchase-bill-dialog";
import { BillDetailDialog } from "@/components/purchases/bill-detail-dialog";
import { PaymentDialog } from "@/components/payments/payment-dialog";
import { PaymentDetailDialog } from "@/components/payments/payment-detail-dialog";
import { daysAgoDatePK, formatDatePK, formatPKRAbs, formatVendorBalance, todayDatePK } from "@/lib/format";
import type { DashboardStats, Organization, VendorCategory, VendorSummary } from "@/types/domain";

const CATEGORY_COLORS = ["#1d4ed8", "#0f766e", "#b45309", "#6d28d9", "#be123c", "#475569"];

interface DashboardClientProps {
  initialStats: DashboardStats;
  organization: Organization;
  categories: VendorCategory[];
  vendors: VendorSummary[];
}

export function DashboardClient({
  initialStats,
  organization,
  categories,
  vendors: initialVendors,
}: DashboardClientProps) {
  const [stats, setStats] = useState<DashboardStats>(initialStats);
  const [vendors, setVendors] = useState<VendorSummary[]>(initialVendors);
  const [preset, setPreset] = useState<"30d" | "90d" | "6m" | "all" | "custom">("6m");
  const [dateFrom, setDateFrom] = useState(daysAgoDatePK(180));
  const [dateTo, setDateTo] = useState(todayDatePK());
  const [loading, setLoading] = useState(false);

  const [vendorModalOpen, setVendorModalOpen] = useState(false);
  const [billModalOpen, setBillModalOpen] = useState(false);
  const [paymentModalOpen, setPaymentModalOpen] = useState(false);
  const [inspectBillId, setInspectBillId] = useState<string | null>(null);
  const [inspectPaymentId, setInspectPaymentId] = useState<string | null>(null);

  const refreshAll = useCallback(async (from?: string, to?: string) => {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (from) qs.set("dateFrom", from);
      if (to) qs.set("dateTo", to);
      const [statsRes, vendorsRes] = await Promise.all([
        fetch(`/api/dashboard?${qs.toString()}`),
        fetch(`/api/vendors?pageSize=200`),
      ]);
      if (statsRes.ok) {
        const d = await statsRes.json();
        setStats(d.stats);
      }
      if (vendorsRes.ok) {
        const v = await vendorsRes.json();
        setVendors(v.items || []);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  function applyPreset(next: "30d" | "90d" | "6m" | "all") {
    setPreset(next);
    const today = todayDatePK();
    if (next === "all") {
      setDateFrom("");
      setDateTo("");
      refreshAll(undefined, undefined);
      return;
    }
    const days = next === "30d" ? 30 : next === "90d" ? 90 : 180;
    const from = daysAgoDatePK(days);
    setDateFrom(from);
    setDateTo(today);
    refreshAll(from, today);
  }

  const categoryChartData = stats.categoryBreakdown.map((c) => ({
    name: c.categoryName,
    amountPKR: Math.round(c.totalPaisa / 100),
    billCount: c.billCount,
  }));

  const trendChartData = stats.monthlyTrend.map((m) => ({
    name: m.label,
    Purchases: Math.round(m.purchasesPaisa / 100),
    Payments: Math.round(m.paymentsPaisa / 100),
  }));

  return (
    <div className="space-y-6">
      {/* Top Action & Date Filter Bar */}
      <div className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-xs lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-700 mr-1">
            <Calendar className="h-4 w-4 text-blue-600" /> Period:
          </div>
          {(
            [
              { id: "30d", label: "30 Days" },
              { id: "90d", label: "90 Days" },
              { id: "6m", label: "6 Months" },
              { id: "all", label: "All Time" },
            ] as const
          ).map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => applyPreset(p.id)}
              className={`rounded-lg px-2.5 py-1.5 text-xs font-medium transition ${
                preset === p.id
                  ? "bg-blue-700 text-white"
                  : "bg-slate-100 text-slate-700 hover:bg-slate-200"
              }`}
            >
              {p.label}
            </button>
          ))}
          <div className="flex items-center gap-1.5">
            <Input
              type="date"
              className="h-8 w-34 text-xs"
              value={dateFrom}
              onChange={(e) => {
                setPreset("custom");
                setDateFrom(e.target.value);
              }}
            />
            <span className="text-xs text-slate-400">to</span>
            <Input
              type="date"
              className="h-8 w-34 text-xs"
              value={dateTo}
              onChange={(e) => {
                setPreset("custom");
                setDateTo(e.target.value);
              }}
            />
            <Button
              size="sm"
              variant="secondary"
              onClick={() => refreshAll(dateFrom || undefined, dateTo || undefined)}
              disabled={loading}
            >
              {loading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : "Apply"}
            </Button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="outline" onClick={() => setVendorModalOpen(true)}>
            <UserPlus className="h-4 w-4" /> Add Vendor
          </Button>
          <Button size="sm" variant="default" onClick={() => setBillModalOpen(true)}>
            <FilePlus2 className="h-4 w-4" /> Record Purchase
          </Button>
          <Button
            size="sm"
            variant="secondary"
            className="border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100"
            onClick={() => setPaymentModalOpen(true)}
          >
            <Wallet className="h-4 w-4" /> Record Payment
          </Button>
        </div>
      </div>

      {/* KPI Cards: Clearly distinguish All-Time vs Selected-Period */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-5">
        <Card className="border-l-4 border-l-blue-700">
          <CardHeader className="pb-1">
            <div className="flex items-center justify-between">
              <CardDescription className="font-semibold uppercase tracking-wider text-[10px]">
                All-Time Total Payable
              </CardDescription>
              {stats.hasDemoData ? <Badge variant="warning">DEMO</Badge> : null}
            </div>
            <CardTitle className="text-xl font-bold tabular-nums text-slate-900">
              {formatPKRAbs(stats.allTimeTotalPayablePaisa)}
            </CardTitle>
          </CardHeader>
          <CardContent className="text-[11px] text-slate-500">
            {stats.allTimeTotalAdvancePaisa > 0 ? (
              <span className="font-medium text-emerald-700">
                Vendor Advances: {formatPKRAbs(stats.allTimeTotalAdvancePaisa)}
              </span>
            ) : (
              "Net payable across all vendor khatas"
            )}
          </CardContent>
        </Card>

        <Card className="border-l-4 border-l-indigo-600">
          <CardHeader className="pb-1">
            <CardDescription className="font-semibold uppercase tracking-wider text-[10px]">
              Purchases (Selected Period)
            </CardDescription>
            <CardTitle className="text-xl font-bold tabular-nums text-slate-900">
              {formatPKRAbs(stats.periodPurchasesPaisa)}
            </CardTitle>
          </CardHeader>
          <CardContent className="text-[11px] text-slate-500">
            {stats.periodBillCount} posted purchase bill(s)
          </CardContent>
        </Card>

        <Card className="border-l-4 border-l-emerald-600">
          <CardHeader className="pb-1">
            <CardDescription className="font-semibold uppercase tracking-wider text-[10px]">
              Payments (Selected Period)
            </CardDescription>
            <CardTitle className="text-xl font-bold tabular-nums text-emerald-700">
              {formatPKRAbs(stats.periodPaymentsPaisa)}
            </CardTitle>
          </CardHeader>
          <CardContent className="text-[11px] text-slate-500">
            {stats.periodPaymentCount} cash/bank/cheque voucher(s)
          </CardContent>
        </Card>

        <Card className="border-l-4 border-l-slate-700">
          <CardHeader className="pb-1">
            <CardDescription className="font-semibold uppercase tracking-wider text-[10px]">
              All-Time Active Vendors
            </CardDescription>
            <CardTitle className="flex items-center gap-2 text-xl font-bold tabular-nums text-slate-900">
              <Users className="h-5 w-5 text-slate-500" />
              {stats.allTimeActiveVendors}
            </CardTitle>
          </CardHeader>
          <CardContent className="text-[11px] text-slate-500">
            <Link href="/vendors" className="text-blue-700 hover:underline">
              View full vendor directory →
            </Link>
          </CardContent>
        </Card>

        <Card className="border-l-4 border-l-rose-600">
          <CardHeader className="pb-1">
            <CardDescription className="font-semibold uppercase tracking-wider text-[10px]">
              All-Time Overdue (&gt;{organization.preferences.agingThresholds[0]}d)
            </CardDescription>
            <CardTitle className="flex items-center gap-1.5 text-xl font-bold tabular-nums text-rose-700">
              <AlertCircle className="h-5 w-5 shrink-0" />
              {formatPKRAbs(stats.allTimeOverduePayablesPaisa)}
            </CardTitle>
          </CardHeader>
          <CardContent className="text-[11px] text-slate-500">
            <Link href="/reports?tab=aging" className="text-rose-700 hover:underline">
              Inspect unpaid bill aging →
            </Link>
          </CardContent>
        </Card>
      </div>

      {/* Charts Row */}
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Monthly Purchase vs Payment Trend (PKR)</CardTitle>
            <CardDescription>
              Accrual purchases compared with actual cash/bank payments in selected period
            </CardDescription>
          </CardHeader>
          <CardContent className="h-72">
            {trendChartData.length === 0 ? (
              <div className="flex h-full items-center justify-center text-xs text-slate-400">
                No transactions in selected date range.
              </div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={trendChartData}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                  <XAxis dataKey="name" tick={{ fontSize: 11 }} />
                  <YAxis
                    tick={{ fontSize: 11 }}
                    tickFormatter={(v) => `${Math.round(Number(v) / 1000)}k`}
                  />
                  <Tooltip
                    formatter={(value) => [`Rs. ${Number(value).toLocaleString("en-PK")}`, ""]}
                  />
                  <Legend wrapperStyle={{ fontSize: 12 }} />
                  <Bar dataKey="Purchases" fill="#1d4ed8" radius={[4, 4, 0, 0]} />
                  <Bar dataKey="Payments" fill="#059669" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Category-Wise Purchasing Analytics (PKR)</CardTitle>
            <CardDescription>
              Fabric, Thread, Buttons, Embroidery, Badges &amp; Other spend in selected period
            </CardDescription>
          </CardHeader>
          <CardContent className="h-72">
            {categoryChartData.length === 0 ? (
              <div className="flex h-full items-center justify-center text-xs text-slate-400">
                No category purchases in selected date range.
              </div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={categoryChartData} layout="vertical" margin={{ left: 20 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                  <XAxis
                    type="number"
                    tick={{ fontSize: 11 }}
                    tickFormatter={(v) => `${Math.round(Number(v) / 1000)}k`}
                  />
                  <YAxis type="category" dataKey="name" tick={{ fontSize: 11 }} width={85} />
                  <Tooltip
                    formatter={(value) => [`Rs. ${Number(value).toLocaleString("en-PK")}`, "Purchases"]}
                  />
                  <Bar dataKey="amountPKR" radius={[0, 4, 4, 0]}>
                    {categoryChartData.map((_, idx) => (
                      <Cell key={idx} fill={CATEGORY_COLORS[idx % CATEGORY_COLORS.length]} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Top Vendors + Aging Buckets */}
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-3">
        <Card>
          <CardHeader>
            <CardTitle>Top Vendors by Purchase (Period)</CardTitle>
            <CardDescription>Highest purchasing volume in selected period</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="divide-y divide-slate-100 text-xs">
              {stats.topVendorsByPurchase.length === 0 ? (
                <p className="py-6 text-center text-slate-400">No purchases in period.</p>
              ) : (
                stats.topVendorsByPurchase.map((tv) => (
                  <div key={tv.vendorId} className="flex items-center justify-between py-2.5">
                    <Link
                      href={`/vendors/${tv.vendorId}`}
                      className="font-medium text-slate-900 hover:text-blue-700 hover:underline"
                    >
                      {tv.vendorName}
                    </Link>
                    <div className="text-right tabular-nums">
                      <div className="font-semibold text-slate-900">
                        {formatPKRAbs(tv.purchasesPaisa)}
                      </div>
                      <div className="text-[11px] text-slate-500">
                        Bal: {formatVendorBalance(tv.outstandingPaisa).shortLabel}
                      </div>
                    </div>
                  </div>
                ))
              )}
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Highest Outstanding Vendors</CardTitle>
            <CardDescription>All-time highest payable balances</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="divide-y divide-slate-100 text-xs">
              {stats.highestOutstandingVendors.length === 0 ? (
                <p className="py-6 text-center text-slate-400">All vendor accounts are settled.</p>
              ) : (
                stats.highestOutstandingVendors.map((hv) => (
                  <div key={hv.vendorId} className="flex items-center justify-between py-2.5">
                    <div>
                      <Link
                        href={`/vendors/${hv.vendorId}`}
                        className="font-medium text-slate-900 hover:text-blue-700 hover:underline"
                      >
                        {hv.vendorName}
                      </Link>
                      <div className="text-[11px] text-slate-500">
                        {hv.categories.join(", ")}
                      </div>
                    </div>
                    <div className="font-bold tabular-nums text-slate-900">
                      {formatPKRAbs(hv.balancePaisa)}
                    </div>
                  </div>
                ))
              )}
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Unpaid Bills Aging Buckets</CardTitle>
            <CardDescription>Grouped by bill date age (All-Time Open Bills)</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="space-y-3">
              {stats.agingBuckets.map((b) => (
                <div
                  key={b.bucket}
                  className="flex items-center justify-between rounded-lg border border-slate-100 bg-slate-50 px-3 py-2.5 text-xs"
                >
                  <div>
                    <div className="font-semibold text-slate-800">{b.label}</div>
                    <div className="text-[11px] text-slate-500">{b.billCount} unpaid bill(s)</div>
                  </div>
                  <div
                    className={`font-bold tabular-nums ${
                      b.bucket === "90+" && b.amountPaisa > 0
                        ? "text-rose-700"
                        : b.bucket === "61-90" && b.amountPaisa > 0
                        ? "text-amber-700"
                        : "text-slate-900"
                    }`}
                  >
                    {formatPKRAbs(b.amountPaisa)}
                  </div>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Recent Purchases & Recent Payments */}
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
        <Card>
          <CardHeader className="flex flex-row items-center justify-between">
            <div>
              <CardTitle>Recent Purchase Bills</CardTitle>
              <CardDescription>Click any bill to inspect items or void</CardDescription>
            </div>
            <Link
              href="/purchases"
              className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 hover:underline"
            >
              View Register <ArrowUpRight className="h-3.5 w-3.5" />
            </Link>
          </CardHeader>
          <CardContent>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 text-slate-500">
                  <tr>
                    <th className="py-2 pr-2 font-medium">Ref</th>
                    <th className="py-2 pr-2 font-medium">Vendor</th>
                    <th className="py-2 pr-2 font-medium">Date</th>
                    <th className="py-2 text-right font-medium">Total</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {stats.recentPurchases.map((b) => (
                    <tr
                      key={b.id}
                      onClick={() => setInspectBillId(b.id)}
                      className="cursor-pointer hover:bg-slate-50"
                    >
                      <td className="py-2.5 pr-2 font-semibold text-blue-700">{b.internalRef}</td>
                      <td className="py-2.5 pr-2 text-slate-900">{b.vendorName}</td>
                      <td className="py-2.5 pr-2 text-slate-500">{formatDatePK(b.billDate)}</td>
                      <td className="py-2.5 text-right font-semibold tabular-nums text-slate-900">
                        {formatPKRAbs(b.totalPaisa)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between">
            <div>
              <CardTitle>Recent Vendor Payments</CardTitle>
              <CardDescription>Click any voucher to inspect allocations or print PDF</CardDescription>
            </div>
            <Link
              href="/payments"
              className="inline-flex items-center gap-1 text-xs font-medium text-blue-700 hover:underline"
            >
              View Register <ArrowUpRight className="h-3.5 w-3.5" />
            </Link>
          </CardHeader>
          <CardContent>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 text-slate-500">
                  <tr>
                    <th className="py-2 pr-2 font-medium">Voucher</th>
                    <th className="py-2 pr-2 font-medium">Vendor</th>
                    <th className="py-2 pr-2 font-medium">Method</th>
                    <th className="py-2 text-right font-medium">Amount</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {stats.recentPayments.map((p) => (
                    <tr
                      key={p.id}
                      onClick={() => setInspectPaymentId(p.id)}
                      className="cursor-pointer hover:bg-slate-50"
                    >
                      <td className="py-2.5 pr-2 font-semibold text-emerald-700">
                        {p.voucherNumber}
                      </td>
                      <td className="py-2.5 pr-2 text-slate-900">{p.vendorName}</td>
                      <td className="py-2.5 pr-2 text-slate-500">{p.method}</td>
                      <td className="py-2.5 text-right font-semibold tabular-nums text-emerald-700">
                        {formatPKRAbs(p.amountPaisa)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Modals */}
      <VendorFormDialog
        open={vendorModalOpen}
        onOpenChange={setVendorModalOpen}
        categories={categories}
        allowMultipleCategories={organization.preferences.allowMultipleCategoriesPerVendor}
        onSaved={() => refreshAll(dateFrom || undefined, dateTo || undefined)}
      />

      <PurchaseBillDialog
        open={billModalOpen}
        onOpenChange={setBillModalOpen}
        vendors={vendors}
        categories={categories}
        enablePurchaseOrders={organization.preferences.enablePurchaseOrders}
        requireVendorBillNumber={organization.preferences.requireVendorBillNumber}
        onSaved={() => refreshAll(dateFrom || undefined, dateTo || undefined)}
      />

      <PaymentDialog
        open={paymentModalOpen}
        onOpenChange={setPaymentModalOpen}
        vendors={vendors}
        autoAllocateOldestFirst={organization.preferences.autoAllocateOldestFirst}
        onSaved={() => refreshAll(dateFrom || undefined, dateTo || undefined)}
      />

      <BillDetailDialog
        billId={inspectBillId}
        open={Boolean(inspectBillId)}
        onOpenChange={(o) => {
          if (!o) setInspectBillId(null);
        }}
        onVoided={() => refreshAll(dateFrom || undefined, dateTo || undefined)}
      />

      <PaymentDetailDialog
        paymentId={inspectPaymentId}
        open={Boolean(inspectPaymentId)}
        onOpenChange={(o) => {
          if (!o) setInspectPaymentId(null);
        }}
        onVoided={() => refreshAll(dateFrom || undefined, dateTo || undefined)}
        onUpdated={() => refreshAll(dateFrom || undefined, dateTo || undefined)}
      />
    </div>
  );
}

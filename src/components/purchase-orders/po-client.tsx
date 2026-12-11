"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ArrowUpRight, ClipboardPlus, Loader2, Plus, RotateCcw, Search, Trash2 } from "lucide-react";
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
import { Input, Label, Select, Textarea } from "@/components/ui/input";
import { useToast } from "@/components/ui/toast";
import { formatDatePK, formatPKRAbs, todayDatePK } from "@/lib/format";
import type { ItemUnit, PurchaseOrder, VendorCategory, VendorSummary } from "@/types/domain";

interface POClientProps {
  initialPOs: PurchaseOrder[];
  vendors: VendorSummary[];
  categories: VendorCategory[];
}

function sanitizeDecimalInput(raw: string): string {
  const cleaned = raw.replace(/[^0-9.]/g, "");
  const dotIdx = cleaned.indexOf(".");
  if (dotIdx === -1) return cleaned;
  return cleaned.slice(0, dotIdx + 1) + cleaned.slice(dotIdx + 1).replace(/\./g, "");
}

export function POClient({ initialPOs, vendors, categories }: POClientProps) {
  const { toast } = useToast();
  const [pos, setPos] = useState<PurchaseOrder[]>(initialPOs);
  const [loading, setLoading] = useState(false);
  const [filterVendorId, setFilterVendorId] = useState("all");
  const [filterStatus, setFilterStatus] = useState("all");
  const [search, setSearch] = useState("");
  const reqSeqRef = useRef(0);
  const searchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [createOpen, setCreateOpen] = useState(false);

  const [vendorId, setVendorId] = useState(vendors[0]?.id || "");
  const [orderDate, setOrderDate] = useState(todayDatePK());
  const [expectedDate, setExpectedDate] = useState("");
  const [notes, setNotes] = useState("");
  const [items, setItems] = useState<
    Array<{
      description: string;
      categoryId: string;
      orderedQty: string;
      unit: ItemUnit;
      estimatedRate: string;
    }>
  >([
    {
      description: "",
      categoryId: categories[0]?.id || "",
      orderedQty: "100",
      unit: "m",
      estimatedRate: "0",
    },
  ]);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    return () => {
      if (searchTimerRef.current) clearTimeout(searchTimerRef.current);
    };
  }, []);

  const reloadPOs = useCallback(
    async (opts?: { vendorId?: string; status?: string; search?: string }) => {
      const reqId = ++reqSeqRef.current;
      setLoading(true);
      try {
        const qs = new URLSearchParams();
        const vId = opts?.vendorId ?? filterVendorId;
        const st = opts?.status ?? filterStatus;
        const q = opts?.search ?? search;
        if (vId && vId !== "all") qs.set("vendorId", vId);
        if (st && st !== "all") qs.set("status", st);
        if (q.trim()) qs.set("search", q.trim());
        const res = await fetch(`/api/purchase-orders?${qs.toString()}`);
        if (res.ok && reqId === reqSeqRef.current) {
          const d = await res.json();
          setPos(d.purchaseOrders || []);
        }
      } finally {
        if (reqId === reqSeqRef.current) setLoading(false);
      }
    },
    [filterVendorId, filterStatus, search]
  );

  const hasActiveFilters = filterVendorId !== "all" || filterStatus !== "all" || search.trim().length > 0;

  function clearFilters() {
    if (searchTimerRef.current) clearTimeout(searchTimerRef.current);
    setFilterVendorId("all");
    setFilterStatus("all");
    setSearch("");
    reloadPOs({ vendorId: "all", status: "all", search: "" });
  }

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await fetch("/api/purchase-orders", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          vendorId,
          orderDate,
          expectedDate: expectedDate || null,
          notes: notes || null,
          items: items.map((it) => ({
            description: it.description,
            categoryId: it.categoryId || null,
            orderedQty: Number(it.orderedQty),
            unit: it.unit,
            estimatedRate: Number(it.estimatedRate || 0),
          })),
        }),
      });
      const d = await res.json();
      if (!res.ok) {
        toast({ variant: "error", title: "Failed to create PO", description: d.error });
        setSaving(false);
        return;
      }
      toast({
        variant: "success",
        title: `Created ${d.purchaseOrder.poNumber}`,
        description: "Optional PO ready to open, receive goods, or link to bills.",
      });
      setCreateOpen(false);
      await reloadPOs();
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-white p-4 shadow-xs lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-1 flex-wrap items-center gap-2">
          <div className="relative w-full sm:w-56">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
            <Input
              placeholder="Search PO #, vendor, item..."
              className="pl-9"
              value={search}
              onChange={(e) => {
                const val = e.target.value;
                setSearch(val);
                if (searchTimerRef.current) clearTimeout(searchTimerRef.current);
                searchTimerRef.current = setTimeout(() => {
                  reloadPOs({ search: val });
                }, 180);
              }}
            />
          </div>
          <Select
            aria-label="Filter POs by vendor"
            className="w-44"
            value={filterVendorId}
            onChange={(e) => {
              setFilterVendorId(e.target.value);
              reloadPOs({ vendorId: e.target.value });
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
            aria-label="Filter POs by status"
            className="w-36"
            value={filterStatus}
            onChange={(e) => {
              setFilterStatus(e.target.value);
              reloadPOs({ status: e.target.value });
            }}
          >
            <option value="all">All PO Status</option>
            <option value="open">Open</option>
            <option value="partial">Partial</option>
            <option value="fulfilled">Fulfilled</option>
            <option value="cancelled">Cancelled</option>
          </Select>
          {hasActiveFilters ? (
            <Button type="button" size="sm" variant="ghost" onClick={clearFilters}>
              <RotateCcw className="h-3.5 w-3.5" /> Clear
            </Button>
          ) : null}
        </div>
        <Button onClick={() => setCreateOpen(true)}>
          <ClipboardPlus className="h-4 w-4" /> Create Purchase Order
        </Button>
      </div>

      {loading ? (
        <Card className="p-8 text-center text-xs text-slate-400">Loading Purchase Orders...</Card>
      ) : pos.length === 0 ? (
        <Card className="p-8 text-center text-xs text-slate-500">
          {hasActiveFilters
            ? "No Purchase Orders match your selected filters."
            : 'No Purchase Orders created yet. Click "Create Purchase Order" to create one.'}
        </Card>
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {pos.map((po) => (
            <Card key={po.id} className="transition-shadow hover:shadow-md">
              <CardHeader className="flex flex-row items-start justify-between gap-3">
                <div className="min-w-0">
                  <CardTitle className="flex flex-wrap items-center gap-2">
                    <Link
                      href={`/purchase-orders/${po.id}`}
                      className="text-blue-700 hover:underline"
                    >
                      {po.poNumber}
                    </Link>
                    <Badge
                      variant={
                        po.status === "fulfilled"
                          ? "success"
                          : po.status === "partial"
                          ? "warning"
                          : po.status === "cancelled"
                          ? "danger"
                          : "primary"
                      }
                    >
                      {po.status.toUpperCase()}
                    </Badge>
                    {po.isDemo ? <Badge variant="warning">DEMO</Badge> : null}
                  </CardTitle>
                  <CardDescription className="mt-1">
                    <Link
                      href={`/vendors/${po.vendorId}`}
                      className="font-medium text-slate-700 hover:text-blue-700 hover:underline"
                    >
                      {po.vendorName}
                    </Link>{" "}
                    • Ordered: {formatDatePK(po.orderDate)}
                    {po.expectedDate ? ` • Expected: ${formatDatePK(po.expectedDate)}` : ""}
                  </CardDescription>
                </div>

                <Button asChild size="sm" variant="default" className="shrink-0">
                  <Link href={`/purchase-orders/${po.id}`}>
                    Open <ArrowUpRight className="h-3.5 w-3.5" />
                  </Link>
                </Button>
              </CardHeader>
              <CardContent className="space-y-2 text-xs">
                <div className="overflow-x-auto rounded-lg border border-slate-200">
                  <table className="w-full text-left">
                    <thead className="bg-slate-50 text-slate-600">
                      <tr>
                        <th className="px-3 py-2 font-medium">Item</th>
                        <th className="px-3 py-2 text-right font-medium">Ordered</th>
                        <th className="px-3 py-2 text-right font-medium">Received</th>
                        <th className="px-3 py-2 text-right font-medium">Remaining</th>
                        <th className="px-3 py-2 text-right font-medium">Est. Rate</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {(po.items ?? []).map((it) => {
                        const rec = it.receivedQty || 0;
                        const rem = Math.max(0, it.orderedQty - rec);
                        return (
                          <tr key={it.id}>
                            <td className="px-3 py-2 font-medium text-slate-900">{it.description}</td>
                            <td className="px-3 py-2 text-right tabular-nums">
                              {it.orderedQty} {it.unit}
                            </td>
                            <td className="px-3 py-2 text-right tabular-nums text-emerald-700">
                              {rec} {it.unit}
                            </td>
                            <td className="px-3 py-2 text-right tabular-nums text-slate-700">
                              {rem} {it.unit}
                            </td>
                            <td className="px-3 py-2 text-right tabular-nums">
                              {formatPKRAbs(it.estimatedRatePaisa)}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                {po.notes ? <p className="text-slate-500">{po.notes}</p> : null}
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="max-w-3xl">
          <DialogHeader>
            <DialogTitle>Create Optional Purchase Order</DialogTitle>
            <DialogDescription>
              Track ordered vs received quantities directly or when posting delivered bills.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleCreate} className="space-y-4">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div>
                <Label>Vendor *</Label>
                <Select value={vendorId} onChange={(e) => setVendorId(e.target.value)} required>
                  {vendors.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.name}
                    </option>
                  ))}
                </Select>
              </div>
              <div>
                <Label>Order Date *</Label>
                <Input
                  type="date"
                  required
                  value={orderDate}
                  onChange={(e) => setOrderDate(e.target.value)}
                />
              </div>
              <div>
                <Label>Expected Date</Label>
                <Input
                  type="date"
                  value={expectedDate}
                  onChange={(e) => setExpectedDate(e.target.value)}
                />
              </div>
            </div>

            <div className="space-y-2 rounded-lg border border-slate-200 p-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-700">Ordered Items</span>
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  onClick={() =>
                    setItems((prev) => [
                      ...prev,
                      {
                        description: "",
                        categoryId: categories[0]?.id || "",
                        orderedQty: "1",
                        unit: "pcs",
                        estimatedRate: "0",
                      },
                    ])
                  }
                >
                  <Plus className="h-3.5 w-3.5" /> Add Row
                </Button>
              </div>
              {items.map((it, idx) => (
                <div key={idx} className="grid grid-cols-12 items-end gap-2 bg-slate-50 p-2 rounded">
                  <div className="col-span-12 sm:col-span-4">
                    <Label>Description *</Label>
                    <Input
                      required
                      value={it.description}
                      onChange={(e) =>
                        setItems((prev) =>
                          prev.map((r, i) => (i === idx ? { ...r, description: e.target.value } : r))
                        )
                      }
                    />
                  </div>
                  <div className="col-span-6 sm:col-span-2">
                    <Label>Category</Label>
                    <Select
                      value={it.categoryId}
                      onChange={(e) =>
                        setItems((prev) =>
                          prev.map((r, i) => (i === idx ? { ...r, categoryId: e.target.value } : r))
                        )
                      }
                    >
                      {categories.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </Select>
                  </div>
                  <div className="col-span-6 sm:col-span-2">
                    <Label>Qty *</Label>
                    <Input
                      type="text"
                      inputMode="decimal"
                      required
                      className="px-2 text-right tabular-nums"
                      value={it.orderedQty}
                      onChange={(e) => {
                        const val = sanitizeDecimalInput(e.target.value);
                        setItems((prev) =>
                          prev.map((r, i) => (i === idx ? { ...r, orderedQty: val } : r))
                        );
                      }}
                    />
                  </div>
                  <div className="col-span-4 sm:col-span-1">
                    <Label>Unit</Label>
                    <Select
                      className="px-1.5"
                      value={it.unit}
                      onChange={(e) =>
                        setItems((prev) =>
                          prev.map((r, i) =>
                            i === idx ? { ...r, unit: e.target.value as ItemUnit } : r
                          )
                        )
                      }
                    >
                      <option value="m">m</option>
                      <option value="kg">kg</option>
                      <option value="pcs">pcs</option>
                      <option value="yard">yard</option>
                      <option value="other">other</option>
                    </Select>
                  </div>
                  <div className="col-span-6 sm:col-span-2">
                    <Label>Est. Rate</Label>
                    <Input
                      type="text"
                      inputMode="decimal"
                      className="px-2 text-right tabular-nums"
                      value={it.estimatedRate}
                      onChange={(e) => {
                        const val = sanitizeDecimalInput(e.target.value);
                        setItems((prev) =>
                          prev.map((r, i) => (i === idx ? { ...r, estimatedRate: val } : r))
                        );
                      }}
                    />
                  </div>
                  <div className="col-span-2 sm:col-span-1 flex justify-end">
                    {items.length > 1 ? (
                      <button
                        type="button"
                        onClick={() => setItems((prev) => prev.filter((_, i) => i !== idx))}
                        className="p-1.5 text-slate-400 hover:text-rose-600"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    ) : null}
                  </div>
                </div>
              ))}
            </div>

            <div>
              <Label>Notes</Label>
              <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} />
            </div>

            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => setCreateOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={saving}>
                {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : "Create PO"}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}

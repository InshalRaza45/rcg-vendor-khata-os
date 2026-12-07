"use client";

import React, { useMemo, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  ArrowLeft,
  Ban,
  Edit3,
  FileText,
  History,
  Loader2,
  PackageCheck,
  Plus,
  Trash2,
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
import { Input, Label, Select, Textarea } from "@/components/ui/input";
import { useToast } from "@/components/ui/toast";
import { formatDatePK, formatDateTimePK, formatPKRAbs, todayDatePK } from "@/lib/format";
import type {
  ItemUnit,
  PurchaseOrderDetail,
  SessionUser,
  VendorCategory,
} from "@/types/domain";

interface PODetailClientProps {
  initialPO: PurchaseOrderDetail;
  categories: VendorCategory[];
  user: SessionUser;
}

function sanitizeDecimalInput(raw: string): string {
  const cleaned = raw.replace(/[^0-9.]/g, "");
  const dotIdx = cleaned.indexOf(".");
  if (dotIdx === -1) return cleaned;
  return cleaned.slice(0, dotIdx + 1) + cleaned.slice(dotIdx + 1).replace(/\./g, "");
}

export function PODetailClient({ initialPO, categories, user }: PODetailClientProps) {
  const { toast } = useToast();
  const [po, setPo] = useState<PurchaseOrderDetail>(initialPO);

  const [receiveOpen, setReceiveOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [cancelOpen, setCancelOpen] = useState(false);

  // Receive Goods Modal State
  const [recDate, setRecDate] = useState(todayDatePK());
  const [recRef, setRecRef] = useState("");
  const [recNotes, setRecNotes] = useState("");
  const [recQtyMap, setRecQtyMap] = useState<Record<string, string>>({});
  const [overApproved, setOverApproved] = useState(false);
  const [overReason, setOverReason] = useState("");
  const [receiving, setReceiving] = useState(false);
  const [recError, setRecError] = useState<string | null>(null);

  // Edit PO Modal State
  const [editOrderDate, setEditOrderDate] = useState(po.orderDate);
  const [editExpectedDate, setEditExpectedDate] = useState(po.expectedDate || "");
  const [editNotes, setEditNotes] = useState(po.notes || "");
  const [editReason, setEditReason] = useState("");
  const [editItems, setEditItems] = useState<
    Array<{
      id?: string;
      description: string;
      categoryId: string;
      orderedQty: string;
      receivedQty: number;
      unit: ItemUnit;
      estimatedRate: string;
    }>
  >([]);
  const [savingEdit, setSavingEdit] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);

  // Cancel PO State
  const [cancelReason, setCancelReason] = useState("");
  const [cancelling, setCancelling] = useState(false);
  const [cancelError, setCancelError] = useState<string | null>(null);

  const items = useMemo(() => po.items ?? [], [po.items]);

  const totalEstimatedPaisa = useMemo(
    () =>
      items.reduce(
        (sum, it) => sum + Math.round(it.orderedQty * it.estimatedRatePaisa),
        0
      ),
    [items]
  );

  const hasOverReceiptEntry = useMemo(() => {
    return items.some((it) => {
      const entered = Number(recQtyMap[it.id] || 0);
      if (!Number.isFinite(entered) || entered <= 0) return false;
      const rem = Math.max(0, it.orderedQty - (it.receivedQty || 0));
      return entered > rem + 1e-6;
    });
  }, [items, recQtyMap]);

  function openReceiveModal() {
    const initialMap: Record<string, string> = {};
    for (const it of items) {
      const rem = Math.max(0, it.orderedQty - (it.receivedQty || 0));
      initialMap[it.id] = rem > 0 ? String(rem) : "";
    }
    setRecDate(todayDatePK());
    setRecRef("");
    setRecNotes("");
    setRecQtyMap(initialMap);
    setOverApproved(false);
    setOverReason("");
    setRecError(null);
    setReceiveOpen(true);
  }

  function openEditModal() {
    setEditOrderDate(po.orderDate);
    setEditExpectedDate(po.expectedDate || "");
    setEditNotes(po.notes || "");
    setEditReason("");
    setEditError(null);
    setEditItems(
      items.map((it) => ({
        id: it.id,
        description: it.description,
        categoryId: it.categoryId || categories[0]?.id || "",
        orderedQty: String(it.orderedQty),
        receivedQty: it.receivedQty || 0,
        unit: it.unit,
        estimatedRate: (it.estimatedRatePaisa / 100).toString(),
      }))
    );
    setEditOpen(true);
  }

  async function handleReceiveSubmit(e: React.FormEvent) {
    e.preventDefault();
    setRecError(null);

    const payloadItems: { poItemId: string; receivedQty: number }[] = [];
    for (const it of items) {
      const raw = (recQtyMap[it.id] || "").trim();
      if (!raw) continue;
      const qty = Number(raw);
      if (!Number.isFinite(qty) || qty <= 0) {
        setRecError(`Invalid receiving quantity for "${it.description}"`);
        return;
      }
      payloadItems.push({ poItemId: it.id, receivedQty: qty });
    }

    if (payloadItems.length === 0) {
      setRecError("Enter a positive quantity for at least one item to receive.");
      return;
    }

    if (hasOverReceiptEntry && user.role !== "admin") {
      setRecError("Receiving above remaining quantity requires Admin authorization.");
      return;
    }
    if (hasOverReceiptEntry && !overApproved) {
      setRecError("Check 'Approve Over-Receipt' and enter a reason to receive above remaining quantity.");
      return;
    }

    setReceiving(true);
    try {
      const res = await fetch(`/api/purchase-orders/${encodeURIComponent(po.id)}/receive`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          receivedDate: recDate,
          reference: recRef || null,
          notes: recNotes || null,
          overReceiptApproved: hasOverReceiptEntry && overApproved,
          overReceiptReason: hasOverReceiptEntry && overApproved ? overReason : null,
          items: payloadItems,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setRecError(data.error || "Failed to record goods receipt");
        setReceiving(false);
        return;
      }
      setPo(data.purchaseOrder);
      setReceiveOpen(false);
      toast({
        variant: "success",
        title: `Recorded ${data.receipt.receiptNumber}`,
        description: `PO ${data.purchaseOrder.poNumber} status is now ${data.purchaseOrder.status.toUpperCase()}.`,
      });
    } catch {
      setRecError("Network error while recording goods receipt");
    } finally {
      setReceiving(false);
    }
  }

  async function handleEditSubmit(e: React.FormEvent) {
    e.preventDefault();
    setEditError(null);
    if (editReason.trim().length < 5) {
      setEditError("Provide an edit reason (min 5 characters)");
      return;
    }
    setSavingEdit(true);
    try {
      const res = await fetch(`/api/purchase-orders/${encodeURIComponent(po.id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          orderDate: editOrderDate,
          expectedDate: editExpectedDate || null,
          notes: editNotes || null,
          reason: editReason.trim(),
          items: editItems.map((it) => ({
            id: it.id,
            description: it.description,
            categoryId: it.categoryId || null,
            orderedQty: Number(it.orderedQty),
            unit: it.unit,
            estimatedRate: Number(it.estimatedRate || 0),
          })),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setEditError(data.error || "Failed to update PO");
        setSavingEdit(false);
        return;
      }
      setPo(data.purchaseOrder);
      setEditOpen(false);
      toast({
        variant: "success",
        title: `Updated ${data.purchaseOrder.poNumber}`,
        description: "PO changes saved with audit trail.",
      });
    } catch {
      setEditError("Network error while updating PO");
    } finally {
      setSavingEdit(false);
    }
  }

  async function handleCancelSubmit(e: React.FormEvent) {
    e.preventDefault();
    setCancelError(null);
    if (cancelReason.trim().length < 5) {
      setCancelError("Provide a cancellation reason (min 5 characters)");
      return;
    }
    setCancelling(true);
    try {
      const res = await fetch(`/api/purchase-orders/${encodeURIComponent(po.id)}/cancel`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason: cancelReason.trim() }),
      });
      const data = await res.json();
      if (!res.ok) {
        setCancelError(data.error || "Failed to cancel PO");
        setCancelling(false);
        return;
      }
      setPo(data.purchaseOrder);
      setCancelOpen(false);
      setCancelReason("");
      toast({
        variant: "success",
        title: `Cancelled ${data.purchaseOrder.poNumber}`,
        description: "Cancellation logged in audit history.",
      });
    } catch {
      setCancelError("Network error while cancelling PO");
    } finally {
      setCancelling(false);
    }
  }

  const canCancel =
    po.status === "open" || (po.status === "partial" && user.role === "admin");

  return (
    <div className="space-y-5">
      {/* Header & Actions */}
      <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
          <div>
            <Link
              href="/purchase-orders"
              className="mb-2 inline-flex items-center gap-1 text-xs font-medium text-slate-500 hover:text-blue-700"
            >
              <ArrowLeft className="h-3.5 w-3.5" /> Back to Purchase Orders
            </Link>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-xl font-bold text-slate-900">{po.poNumber}</h2>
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
              {po.isDemo ? <Badge variant="warning">DEMO DATA</Badge> : null}
            </div>
            <div className="mt-1 text-xs text-slate-600">
              Vendor:{" "}
              <Link
                href={`/vendors/${po.vendorId}`}
                className="font-semibold text-blue-700 hover:underline"
              >
                {po.vendorName}
              </Link>{" "}
              • Order Date: {formatDatePK(po.orderDate)}
              {po.expectedDate ? ` • Expected Delivery: ${formatDatePK(po.expectedDate)}` : ""}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {po.status !== "cancelled" ? (
              <>
                <Button size="sm" variant="outline" onClick={openEditModal}>
                  <Edit3 className="h-3.5 w-3.5" /> Edit Purchase Order
                </Button>
                <Button size="sm" onClick={openReceiveModal}>
                  <PackageCheck className="h-3.5 w-3.5" /> Receive Goods
                </Button>
              </>
            ) : null}
            <Button
              size="sm"
              variant="secondary"
              onClick={() => {
                document
                  .getElementById("receiving-history")
                  ?.scrollIntoView({ behavior: "smooth" });
              }}
            >
              <History className="h-3.5 w-3.5" /> View Receiving History (
              {po.receipts.length + po.billDeliveries.length})
            </Button>
            {canCancel ? (
              <Button
                size="sm"
                variant="outline"
                className="border-rose-200 text-rose-700 hover:bg-rose-50"
                onClick={() => {
                  setCancelError(null);
                  setCancelReason("");
                  setCancelOpen(true);
                }}
              >
                <Ban className="h-3.5 w-3.5" /> Cancel Purchase Order
              </Button>
            ) : null}
          </div>
        </div>
      </div>

      {/* PO Information Summary */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card>
          <CardHeader className="pb-1">
            <CardDescription>Vendor</CardDescription>
            <CardTitle className="text-sm">
              <Link href={`/vendors/${po.vendorId}`} className="text-blue-700 hover:underline">
                {po.vendorName}
              </Link>
            </CardTitle>
          </CardHeader>
          <CardContent className="text-xs text-slate-500">
            Entered by: {po.enteredByName || "—"}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-1">
            <CardDescription>Order &amp; Expected Dates</CardDescription>
            <CardTitle className="text-sm">{formatDatePK(po.orderDate)}</CardTitle>
          </CardHeader>
          <CardContent className="text-xs text-slate-500">
            Expected: {po.expectedDate ? formatDatePK(po.expectedDate) : "Not specified"}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-1">
            <CardDescription>Estimated Order Value</CardDescription>
            <CardTitle className="text-base tabular-nums">
              {formatPKRAbs(totalEstimatedPaisa)}
            </CardTitle>
          </CardHeader>
          <CardContent className="text-xs text-slate-500">
            {items.length} line item(s)
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-1">
            <CardDescription>Notes</CardDescription>
          </CardHeader>
          <CardContent className="pt-0 text-xs text-slate-700">
            {po.notes || "No notes recorded."}
          </CardContent>
        </Card>
      </div>

      {/* Items Table */}
      <Card>
        <CardHeader>
          <CardTitle>Purchase Order Items &amp; Delivery Progress</CardTitle>
          <CardDescription>
            Tracks ordered, received, and remaining quantities across direct goods receipts and linked bills.
          </CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-y border-slate-200 bg-slate-50 text-slate-700">
                <tr>
                  <th className="px-4 py-2.5 font-semibold">Item Name / Description</th>
                  <th className="px-4 py-2.5 font-semibold">Unit</th>
                  <th className="px-4 py-2.5 text-right font-semibold">Ordered Qty</th>
                  <th className="px-4 py-2.5 text-right font-semibold">Received Qty</th>
                  <th className="px-4 py-2.5 text-right font-semibold">Remaining Qty</th>
                  <th className="px-4 py-2.5 text-right font-semibold">Est. Unit Rate</th>
                  <th className="px-4 py-2.5 text-right font-semibold">Est. Total</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {items.map((it) => {
                  const rec = it.receivedQty || 0;
                  const rem = Math.max(0, it.orderedQty - rec);
                  const excess = rec > it.orderedQty ? rec - it.orderedQty : 0;
                  const estTotal = Math.round(it.orderedQty * it.estimatedRatePaisa);
                  return (
                    <tr key={it.id}>
                      <td className="px-4 py-3">
                        <div className="font-semibold text-slate-900">{it.description}</div>
                        {it.categoryName ? (
                          <div className="text-[11px] text-slate-500">{it.categoryName}</div>
                        ) : null}
                      </td>
                      <td className="px-4 py-3 text-slate-600">{it.unit}</td>
                      <td className="px-4 py-3 text-right font-medium tabular-nums">
                        {it.orderedQty}
                      </td>
                      <td className="px-4 py-3 text-right font-semibold tabular-nums text-emerald-700">
                        {rec}
                        {excess > 0 ? (
                          <span className="ml-1 text-[10px] text-amber-700">
                            (+{excess} over)
                          </span>
                        ) : null}
                      </td>
                      <td className="px-4 py-3 text-right font-semibold tabular-nums">
                        <span className={rem > 0 ? "text-slate-900" : "text-emerald-700"}>
                          {rem}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right tabular-nums">
                        {formatPKRAbs(it.estimatedRatePaisa)}
                      </td>
                      <td className="px-4 py-3 text-right font-semibold tabular-nums">
                        {formatPKRAbs(estTotal)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot className="border-t border-slate-200 bg-slate-50">
                <tr>
                  <td colSpan={6} className="px-4 py-2.5 text-right font-bold text-slate-700">
                    Total Estimated Order Value:
                  </td>
                  <td className="px-4 py-2.5 text-right font-bold tabular-nums text-slate-900">
                    {formatPKRAbs(totalEstimatedPaisa)}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        </CardContent>
      </Card>

      {/* Receiving History */}
      <Card id="receiving-history">
        <CardHeader>
          <CardTitle>Receiving History</CardTitle>
          <CardDescription>
            Immutable chronological log of Goods Receipts (GRNs) and Purchase Bill deliveries linked to this PO.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4 text-xs">
          {po.receipts.length === 0 && po.billDeliveries.length === 0 ? (
            <div className="rounded-lg border border-dashed border-slate-200 p-6 text-center text-slate-400">
              No deliveries or goods receipts recorded against this Purchase Order yet.
            </div>
          ) : (
            <div className="space-y-3">
              {po.receipts.map((r) => (
                <div
                  key={r.id}
                  className="rounded-xl border border-slate-200 bg-slate-50/70 p-4"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Badge variant="success">{r.receiptNumber}</Badge>
                      <span className="font-semibold text-slate-900">
                        Received on {formatDatePK(r.receivedDate)}
                      </span>
                      {r.reference ? (
                        <span className="text-slate-600">• Ref: {r.reference}</span>
                      ) : null}
                      {r.overReceiptApproved ? (
                        <Badge variant="warning">Over-Receipt Approved</Badge>
                      ) : null}
                    </div>
                    <span className="text-[11px] text-slate-500">
                      Recorded by {r.enteredByName} ({formatDateTimePK(r.createdAt)})
                    </span>
                  </div>
                  <ul className="mt-2 space-y-1 text-slate-700">
                    {r.items.map((ri) => (
                      <li key={ri.id}>
                        • <strong>{ri.description}</strong>: {ri.receivedQty} {ri.unit}
                      </li>
                    ))}
                  </ul>
                  {r.overReceiptReason ? (
                    <div className="mt-1.5 text-[11px] text-amber-800">
                      Over-Receipt Reason: {r.overReceiptReason}
                    </div>
                  ) : null}
                  {r.notes ? <div className="mt-1 text-slate-500">Notes: {r.notes}</div> : null}
                </div>
              ))}

              {po.billDeliveries.map((bd, idx) => (
                <div
                  key={`${bd.billId}-${bd.poItemId}-${idx}`}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-blue-200/70 bg-blue-50/40 p-4"
                >
                  <div>
                    <div className="flex items-center gap-2">
                      <Badge variant="primary">
                        <FileText className="mr-1 h-3 w-3" /> {bd.internalRef}
                      </Badge>
                      <span className="font-semibold text-slate-900">
                        Bill Delivery on {formatDatePK(bd.receivedDate || bd.billDate)}
                      </span>
                      {bd.vendorBillNumber ? (
                        <span className="text-slate-600">(Vendor #{bd.vendorBillNumber})</span>
                      ) : null}
                    </div>
                    <div className="mt-1 text-slate-700">
                      • <strong>{bd.description}</strong>: {bd.quantity} {bd.unit}
                    </div>
                  </div>
                  <Link
                    href={`/purchases?billId=${bd.billId}`}
                    className="font-medium text-blue-700 hover:underline"
                  >
                    Open Linked Bill →
                  </Link>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Receive Goods Modal */}
      <Dialog open={receiveOpen} onOpenChange={setReceiveOpen}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>Receive Goods — {po.poNumber}</DialogTitle>
            <DialogDescription>
              Record partial or full delivery. Multiple receipts are supported and preserved in history.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleReceiveSubmit} className="space-y-4">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <Label htmlFor="rec-date">Receiving Date *</Label>
                <Input
                  id="rec-date"
                  type="date"
                  required
                  value={recDate}
                  onChange={(e) => setRecDate(e.target.value)}
                />
              </div>
              <div>
                <Label htmlFor="rec-ref">Delivery Challan / Reference #</Label>
                <Input
                  id="rec-ref"
                  placeholder="Optional challan or gate pass #"
                  value={recRef}
                  onChange={(e) => setRecRef(e.target.value)}
                />
              </div>
            </div>

            <div className="rounded-xl border border-slate-200">
              <div className="flex items-center justify-between border-b border-slate-200 bg-slate-50 px-3 py-2 text-xs">
                <span className="font-semibold text-slate-700">Quantities to Receive</span>
                <button
                  type="button"
                  onClick={() => {
                    const next: Record<string, string> = {};
                    for (const it of items) {
                      const rem = Math.max(0, it.orderedQty - (it.receivedQty || 0));
                      next[it.id] = rem > 0 ? String(rem) : "";
                    }
                    setRecQtyMap(next);
                  }}
                  className="font-medium text-blue-700 hover:underline"
                >
                  Fill Remaining Quantities
                </button>
              </div>
              <div className="divide-y divide-slate-200 text-xs">
                {items.map((it) => {
                  const rec = it.receivedQty || 0;
                  const rem = Math.max(0, it.orderedQty - rec);
                  return (
                    <div
                      key={it.id}
                      className="grid grid-cols-12 items-center gap-2 px-3 py-2.5"
                    >
                      <div className="col-span-12 sm:col-span-6">
                        <div className="font-semibold text-slate-900">{it.description}</div>
                        <div className="text-[11px] text-slate-500">
                          Ordered: {it.orderedQty} {it.unit} • Received: {rec} {it.unit} •{" "}
                          <strong>
                            Remaining: {rem} {it.unit}
                          </strong>
                        </div>
                      </div>
                      <div className="col-span-8 sm:col-span-4">
                        <Input
                          type="text"
                          inputMode="decimal"
                          placeholder="0"
                          className="h-8 px-2 text-right tabular-nums"
                          value={recQtyMap[it.id] || ""}
                          onChange={(e) =>
                            setRecQtyMap((prev) => ({
                              ...prev,
                              [it.id]: sanitizeDecimalInput(e.target.value),
                            }))
                          }
                        />
                      </div>
                      <div className="col-span-4 sm:col-span-2 text-slate-600">{it.unit}</div>
                    </div>
                  );
                })}
              </div>
            </div>

            {hasOverReceiptEntry ? (
              <div className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950">
                <div className="flex items-center gap-1.5 font-semibold">
                  <AlertTriangle className="h-4 w-4 text-amber-700" />
                  Over-Receipt Detected
                </div>
                {user.role === "admin" ? (
                  <div className="mt-2 space-y-2">
                    <label className="flex items-center gap-2 font-medium cursor-pointer">
                      <input
                        type="checkbox"
                        checked={overApproved}
                        onChange={(e) => setOverApproved(e.target.checked)}
                        className="h-4 w-4 rounded"
                      />
                      Approve Over-Receipt (Admin Authorization)
                    </label>
                    {overApproved ? (
                      <Input
                        required
                        minLength={5}
                        placeholder="Mandatory reason for approving extra quantity..."
                        value={overReason}
                        onChange={(e) => setOverReason(e.target.value)}
                      />
                    ) : null}
                  </div>
                ) : (
                  <p className="mt-1">
                    Entered quantity exceeds remaining PO quantity. Only an Admin can authorize an over-receipt.
                  </p>
                )}
              </div>
            ) : null}

            <div>
              <Label htmlFor="rec-notes">Notes</Label>
              <Textarea
                id="rec-notes"
                placeholder="Inspection remarks, packaging condition..."
                value={recNotes}
                onChange={(e) => setRecNotes(e.target.value)}
              />
            </div>

            {recError ? (
              <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
                {recError}
              </div>
            ) : null}

            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => setReceiveOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={receiving}>
                {receiving ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" /> Saving Receipt...
                  </>
                ) : (
                  "Save Goods Receipt"
                )}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      {/* Edit PO Modal */}
      <Dialog open={editOpen} onOpenChange={setEditOpen}>
        <DialogContent className="max-w-3xl">
          <DialogHeader>
            <DialogTitle>Edit Purchase Order — {po.poNumber}</DialogTitle>
            <DialogDescription>
              Updates preserve existing receiving links and are recorded in the audit log.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleEditSubmit} className="space-y-4">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <Label>Order Date *</Label>
                <Input
                  type="date"
                  required
                  value={editOrderDate}
                  onChange={(e) => setEditOrderDate(e.target.value)}
                />
              </div>
              <div>
                <Label>Expected Delivery Date</Label>
                <Input
                  type="date"
                  value={editExpectedDate}
                  onChange={(e) => setEditExpectedDate(e.target.value)}
                />
              </div>
            </div>

            <div className="space-y-2 rounded-lg border border-slate-200 p-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-slate-700">Order Items</span>
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  onClick={() =>
                    setEditItems((prev) => [
                      ...prev,
                      {
                        description: "",
                        categoryId: categories[0]?.id || "",
                        orderedQty: "1",
                        receivedQty: 0,
                        unit: "pcs",
                        estimatedRate: "0",
                      },
                    ])
                  }
                >
                  <Plus className="h-3.5 w-3.5" /> Add Row
                </Button>
              </div>
              {editItems.map((it, idx) => (
                <div
                  key={it.id || `new-${idx}`}
                  className="grid grid-cols-12 items-end gap-2 rounded bg-slate-50 p-2"
                >
                  <div className="col-span-12 sm:col-span-4">
                    <Label>Description *</Label>
                    <Input
                      required
                      value={it.description}
                      onChange={(e) =>
                        setEditItems((prev) =>
                          prev.map((r, i) =>
                            i === idx ? { ...r, description: e.target.value } : r
                          )
                        )
                      }
                    />
                  </div>
                  <div className="col-span-6 sm:col-span-2">
                    <Label>Category</Label>
                    <Select
                      value={it.categoryId}
                      onChange={(e) =>
                        setEditItems((prev) =>
                          prev.map((r, i) =>
                            i === idx ? { ...r, categoryId: e.target.value } : r
                          )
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
                    <Label>Ordered Qty *</Label>
                    <Input
                      type="text"
                      inputMode="decimal"
                      required
                      className="px-2 text-right tabular-nums"
                      value={it.orderedQty}
                      onChange={(e) => {
                        const val = sanitizeDecimalInput(e.target.value);
                        setEditItems((prev) =>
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
                        setEditItems((prev) =>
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
                        setEditItems((prev) =>
                          prev.map((r, i) => (i === idx ? { ...r, estimatedRate: val } : r))
                        );
                      }}
                    />
                  </div>
                  <div className="col-span-2 sm:col-span-1 flex justify-end">
                    {editItems.length > 1 && it.receivedQty === 0 ? (
                      <button
                        type="button"
                        onClick={() =>
                          setEditItems((prev) => prev.filter((_, i) => i !== idx))
                        }
                        className="p-1.5 text-slate-400 hover:text-rose-600"
                        title="Remove item"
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
              <Textarea value={editNotes} onChange={(e) => setEditNotes(e.target.value)} />
            </div>

            <div className="rounded-xl border border-amber-200 bg-amber-50 p-3">
              <Label htmlFor="po-edit-reason">
                Reason for Editing Purchase Order (Logged in Audit History) *
              </Label>
              <Input
                id="po-edit-reason"
                required
                minLength={5}
                placeholder="e.g. Updated expected delivery date and increased quantity"
                value={editReason}
                onChange={(e) => setEditReason(e.target.value)}
              />
            </div>

            {editError ? (
              <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
                {editError}
              </div>
            ) : null}

            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => setEditOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={savingEdit}>
                {savingEdit ? <Loader2 className="h-4 w-4 animate-spin" /> : "Save PO Changes"}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      {/* Cancel PO Confirmation Modal */}
      <Dialog open={cancelOpen} onOpenChange={setCancelOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="text-rose-700">
              Cancel Purchase Order {po.poNumber}
            </DialogTitle>
            <DialogDescription>
              Cancelling marks this PO as CANCELLED and prevents further receiving. Existing receiving history is preserved.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleCancelSubmit} className="space-y-3">
            <div>
              <Label htmlFor="po-cancel-reason">Cancellation Reason (Logged in Audit History) *</Label>
              <Input
                id="po-cancel-reason"
                required
                minLength={5}
                placeholder="e.g. Supplier out of stock, order moved to another mill"
                value={cancelReason}
                onChange={(e) => setCancelReason(e.target.value)}
              />
            </div>
            {cancelError ? (
              <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
                {cancelError}
              </div>
            ) : null}
            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="outline" onClick={() => setCancelOpen(false)}>
                Keep PO
              </Button>
              <Button type="submit" variant="destructive" disabled={cancelling}>
                {cancelling ? "Cancelling..." : "Confirm Cancel PO"}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}

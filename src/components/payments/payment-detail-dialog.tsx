"use client";

import React, { useEffect, useState } from "react";
import { Download, Edit3, Loader2, Printer, ShieldAlert } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";
import { useToast } from "@/components/ui/toast";
import { formatDatePK, formatPKRAbs } from "@/lib/format";
import type { Payment, PurchaseBill } from "@/types/domain";

interface PaymentDetailDialogProps {
  paymentId: string | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onVoided?: () => void;
  onUpdated?: () => void;
}

export function PaymentDetailDialog({
  paymentId,
  open,
  onOpenChange,
  onVoided,
  onUpdated,
}: PaymentDetailDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl">
        {open && paymentId ? (
          <PaymentDetailBody
            key={paymentId}
            paymentId={paymentId}
            onOpenChange={onOpenChange}
            onVoided={onVoided}
            onUpdated={onUpdated}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function PaymentDetailBody({
  paymentId,
  onOpenChange,
  onVoided,
  onUpdated,
}: {
  paymentId: string;
  onOpenChange: (open: boolean) => void;
  onVoided?: () => void;
  onUpdated?: () => void;
}) {
  const { toast } = useToast();
  const [payment, setPayment] = useState<Payment | null>(null);
  const [loading, setLoading] = useState(true);
  const [showVoidBox, setShowVoidBox] = useState(false);
  const [voidReason, setVoidReason] = useState("");
  const [voiding, setVoiding] = useState(false);

  const [showAllocBox, setShowAllocBox] = useState(false);
  const [allocBills, setAllocBills] = useState<PurchaseBill[]>([]);
  const [allocInputs, setAllocInputs] = useState<Record<string, string>>({});
  const [allocReason, setAllocReason] = useState("");
  const [allocSaving, setAllocSaving] = useState(false);
  const [allocLoading, setAllocLoading] = useState(false);

  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    fetch(`/api/payments/${encodeURIComponent(paymentId)}`)
      .then((r) => r.json())
      .then((d) => {
        if (!active) return;
        if (d.error) setError(d.error);
        else setPayment(d.payment);
      })
      .catch(() => {
        if (active) setError("Failed to load payment details");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [paymentId]);

  async function openSignedReceipt(attachmentId: string) {
    const res = await fetch(`/api/attachments/${encodeURIComponent(attachmentId)}/signed-url`);
    const data = await res.json();
    if (res.ok && data.signedUrl) {
      window.open(data.signedUrl, "_blank", "noopener,noreferrer");
    }
  }

  async function handleVoid(e: React.FormEvent) {
    e.preventDefault();
    if (!payment) return;
    setVoiding(true);
    setError(null);
    try {
      const res = await fetch(`/api/payments/${encodeURIComponent(payment.id)}/void`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason: voidReason }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Failed to void payment");
        setVoiding(false);
        return;
      }
      setPayment(data.payment);
      setShowVoidBox(false);
      toast({
        variant: "success",
        title: `Voided ${payment.voucherNumber}`,
        description: "Allocations released and reversal entry added to vendor ledger.",
      });
      onVoided?.();
    } catch {
      setError("Network error while voiding payment");
    } finally {
      setVoiding(false);
    }
  }

  async function openAllocationEditor() {
    if (!payment) return;
    setError(null);
    setShowVoidBox(false);
    setShowAllocBox(true);
    setAllocLoading(true);
    try {
      const res = await fetch(
        `/api/bills?vendorId=${encodeURIComponent(payment.vendorId)}&status=posted&pageSize=200`
      );
      const data = await res.json();
      const existingByBill = new Map<string, number>();
      for (const a of payment.allocations ?? []) {
        if (a.status === "active" && a.purchaseBillId) {
          existingByBill.set(a.purchaseBillId, (existingByBill.get(a.purchaseBillId) ?? 0) + a.allocatedPaisa);
        }
      }
      const eligible = ((data.items ?? []) as PurchaseBill[]).filter(
        (b) => b.remainingPaisa > 0 || existingByBill.has(b.id)
      );
      const initInputs: Record<string, string> = {};
      for (const [bId, paisa] of existingByBill.entries()) {
        initInputs[bId] = (paisa / 100).toFixed(2);
      }
      setAllocBills(eligible);
      setAllocInputs(initInputs);
      setAllocReason("");
    } catch {
      setError("Failed to load vendor bills for allocation");
      setShowAllocBox(false);
    } finally {
      setAllocLoading(false);
    }
  }

  async function handleSaveAllocations(e: React.FormEvent) {
    e.preventDefault();
    if (!payment) return;
    setError(null);
    const payloadAllocs: { purchaseBillId: string; allocatedAmount: number }[] = [];
    for (const bill of allocBills) {
      const val = Number(allocInputs[bill.id] || 0);
      if (Number.isFinite(val) && val > 0) {
        payloadAllocs.push({ purchaseBillId: bill.id, allocatedAmount: val });
      }
    }
    const sumPaisa = payloadAllocs.reduce((s, x) => s + Math.round(x.allocatedAmount * 100), 0);
    if (sumPaisa > payment.amountPaisa) {
      setError(`Total allocations (${formatPKRAbs(sumPaisa)}) cannot exceed payment amount (${formatPKRAbs(payment.amountPaisa)}).`);
      return;
    }
    if (allocReason.trim().length < 5) {
      setError("Provide a clear reason (min 5 characters) for updating allocations.");
      return;
    }

    setAllocSaving(true);
    try {
      const res = await fetch(`/api/payments/${encodeURIComponent(payment.id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          allocations: payloadAllocs,
          reason: allocReason.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Failed to update allocations");
        setAllocSaving(false);
        return;
      }
      setPayment(data.payment);
      setShowAllocBox(false);
      toast({
        variant: "success",
        title: `Updated Allocations for ${payment.voucherNumber}`,
        description: "Bill balances and advance split updated permanently.",
      });
      onUpdated?.();
    } catch {
      setError("Network error while updating allocations");
    } finally {
      setAllocSaving(false);
    }
  }

  return (
    <>
        <DialogHeader>
          <DialogTitle>Payment Voucher {payment ? payment.voucherNumber : ""}</DialogTitle>
          <DialogDescription>
            View payment allocations, print/download RCG payment voucher PDF, or void with reason.
          </DialogDescription>
        </DialogHeader>

        {loading ? (
          <div className="flex items-center justify-center py-10 text-sm text-slate-500">
            <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Loading payment...
          </div>
        ) : !payment ? (
          <div className="rounded-lg border border-rose-200 bg-rose-50 p-4 text-xs text-rose-700">
            {error || "Payment not found"}
          </div>
        ) : (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 p-4">
              <div>
                <div className="text-sm font-bold text-slate-900">{payment.vendorName}</div>
                <div className="text-xs text-slate-600">
                  Date: {formatDatePK(payment.paymentDate)} • Method: {payment.method}
                  {payment.reference ? ` • Ref: ${payment.reference}` : ""}
                </div>
                <div className="mt-0.5 text-[11px] text-slate-500">
                  Entered By: {payment.enteredByName || "—"}
                </div>
              </div>
              <div className="text-right">
                <div className="flex items-center justify-end gap-1.5">
                  <Badge variant={payment.status === "voided" ? "danger" : "success"}>
                    {payment.status.toUpperCase()}
                  </Badge>
                  {payment.isDemo ? <Badge variant="warning">DEMO DATA</Badge> : null}
                </div>
                <div className="mt-1 text-lg font-bold tabular-nums text-emerald-700">
                  {formatPKRAbs(payment.amountPaisa)}
                </div>
              </div>
            </div>

            <div className="rounded-lg border border-slate-200">
              <div className="border-b border-slate-200 bg-slate-100 px-3 py-2 text-xs font-semibold text-slate-700">
                Bill Allocations &amp; Advance Breakdown
              </div>
              <div className="divide-y divide-slate-200 text-xs">
                {(payment.allocations ?? []).map((a) => (
                  <div key={a.id} className="flex items-center justify-between px-3 py-2">
                    <div>
                      {a.purchaseBillId ? (
                        <span className="font-medium text-slate-900">
                          Bill {a.billInternalRef}
                          {a.vendorBillNumber ? ` (Vendor #${a.vendorBillNumber})` : ""}
                        </span>
                      ) : (
                        <span className="font-medium text-emerald-700">
                          On-Account Vendor Advance (Unallocated)
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-2">
                      <Badge variant={a.status === "voided" ? "danger" : "default"}>
                        {a.status}
                      </Badge>
                      <span className="font-semibold tabular-nums">
                        {formatPKRAbs(a.allocatedPaisa)}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {payment.notes ? (
              <div className="text-xs text-slate-600">
                <span className="font-semibold text-slate-800">Notes:</span> {payment.notes}
              </div>
            ) : null}

            {payment.attachmentId ? (
              <div className="flex items-center justify-between rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs">
                <span>Receipt Attachment: {payment.attachmentFileName}</span>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => openSignedReceipt(payment.attachmentId!)}
                >
                  <Download className="h-3.5 w-3.5" /> Signed Download
                </Button>
              </div>
            ) : null}

            {payment.status === "voided" ? (
              <div className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800">
                <strong>Voided:</strong> {payment.voidReason}
              </div>
            ) : null}

            {error ? (
              <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
                {error}
              </div>
            ) : null}

            {payment.status === "posted" && showAllocBox ? (
              <form onSubmit={handleSaveAllocations} className="space-y-3 rounded-xl border border-blue-200 bg-blue-50/60 p-4">
                <div className="flex items-center justify-between text-xs font-semibold text-blue-950">
                  <span>Update Bill Allocations ({formatPKRAbs(payment.amountPaisa)} Payment)</span>
                  <span className="tabular-nums text-emerald-700">
                    Unallocated Advance:{" "}
                    {formatPKRAbs(
                      Math.max(
                        0,
                        payment.amountPaisa -
                          allocBills.reduce((s, b) => {
                            const v = Number(allocInputs[b.id] || 0);
                            return s + (Number.isFinite(v) && v > 0 ? Math.round(v * 100) : 0);
                          }, 0)
                      )
                    )}
                  </span>
                </div>
                {allocLoading ? (
                  <div className="py-4 text-center text-xs text-slate-500">Loading vendor bills...</div>
                ) : allocBills.length === 0 ? (
                  <div className="py-2 text-xs text-slate-500">
                    No posted unpaid bills available for this vendor (full payment remains on-account advance).
                  </div>
                ) : (
                  <div className="max-h-48 space-y-2 overflow-y-auto pr-1">
                    {allocBills.map((b) => {
                      const prevAllocForThisPayment = (payment.allocations ?? [])
                        .filter((a) => a.status === "active" && a.purchaseBillId === b.id)
                        .reduce((s, a) => s + a.allocatedPaisa, 0);
                      const maxAllowedPaisa = b.remainingPaisa + prevAllocForThisPayment;
                      return (
                        <div key={b.id} className="grid grid-cols-12 items-center gap-2 rounded border border-slate-200 bg-white px-2.5 py-2 text-xs">
                          <div className="col-span-7">
                            <div className="font-semibold text-slate-900">
                              {b.internalRef} {b.vendorBillNumber ? `(#${b.vendorBillNumber})` : ""}
                            </div>
                            <div className="text-[11px] text-slate-500">
                              Bill {formatDatePK(b.billDate)} • Max Allocatable: {formatPKRAbs(maxAllowedPaisa)}
                            </div>
                          </div>
                          <div className="col-span-5">
                            <Input
                              type="number"
                              step="0.01"
                              min="0"
                              max={(maxAllowedPaisa / 100).toFixed(2)}
                              placeholder="0.00"
                              className="h-8 text-right tabular-nums"
                              value={allocInputs[b.id] ?? ""}
                              onChange={(e) =>
                                setAllocInputs((prev) => ({ ...prev, [b.id]: e.target.value }))
                              }
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
                <div>
                  <Label htmlFor="alloc-update-reason">Reason for Re-Allocation (Audit Trail) *</Label>
                  <Input
                    id="alloc-update-reason"
                    required
                    minLength={5}
                    placeholder="e.g. Applied advance against newly entered bill"
                    value={allocReason}
                    onChange={(e) => setAllocReason(e.target.value)}
                  />
                </div>
                <div className="flex justify-end gap-2">
                  <Button type="button" variant="outline" size="sm" onClick={() => setShowAllocBox(false)}>
                    Cancel
                  </Button>
                  <Button type="submit" size="sm" disabled={allocSaving || allocLoading}>
                    {allocSaving ? "Saving..." : "Save Allocations"}
                  </Button>
                </div>
              </form>
            ) : null}

            {payment.status === "posted" && showVoidBox ? (
              <form onSubmit={handleVoid} className="space-y-3 rounded-xl border border-rose-200 bg-rose-50/70 p-4">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-rose-900">
                  <ShieldAlert className="h-4 w-4 text-rose-600" />
                  Void &amp; Reverse Payment
                </div>
                <div>
                  <Label htmlFor="void-pay-reason">Mandatory Reason (Logged in Audit History) *</Label>
                  <Input
                    id="void-pay-reason"
                    required
                    minLength={5}
                    placeholder="e.g. Cheque bounced / entered against wrong vendor"
                    value={voidReason}
                    onChange={(e) => setVoidReason(e.target.value)}
                  />
                </div>
                <div className="flex justify-end gap-2">
                  <Button type="button" variant="outline" size="sm" onClick={() => setShowVoidBox(false)}>
                    Cancel
                  </Button>
                  <Button type="submit" variant="destructive" size="sm" disabled={voiding}>
                    {voiding ? "Voiding..." : "Confirm Void & Reversal"}
                  </Button>
                </div>
              </form>
            ) : null}

            <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
              <div className="flex gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() =>
                    window.open(
                      `/api/payments/${encodeURIComponent(payment.id)}/voucher`,
                      "_blank",
                      "noopener,noreferrer"
                    )
                  }
                >
                  <Printer className="h-3.5 w-3.5" /> Printable Voucher PDF
                </Button>
                {payment.status === "posted" && !showAllocBox ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={openAllocationEditor}
                  >
                    <Edit3 className="h-3.5 w-3.5" /> Edit Allocations
                  </Button>
                ) : null}
                {payment.status === "posted" && !showVoidBox ? (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="text-rose-700 hover:bg-rose-50"
                    onClick={() => setShowVoidBox(true)}
                  >
                    Void / Reverse
                  </Button>
                ) : null}
              </div>
              <Button type="button" variant="secondary" onClick={() => onOpenChange(false)}>
                Close
              </Button>
            </div>
          </div>
        )}
      </>
  );
}

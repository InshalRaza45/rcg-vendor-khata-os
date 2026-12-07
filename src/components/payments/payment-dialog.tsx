"use client";

import React, { useEffect, useMemo, useState } from "react";
import { Loader2, Sparkles, Upload } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input, Label, Select, Textarea } from "@/components/ui/input";
import { useToast } from "@/components/ui/toast";
import { suggestOldestFirstAllocations, toPaisa } from "@/lib/accounting/math";
import { formatDatePK, formatPKRAbs, formatVendorBalance, todayDatePK } from "@/lib/format";
import type { Payment, PaymentMethod, PurchaseBill, VendorSummary } from "@/types/domain";

interface PaymentDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  vendors: VendorSummary[];
  defaultVendorId?: string;
  autoAllocateOldestFirst: boolean;
  onSaved: (payment: Payment) => void;
}

export function PaymentDialog({
  open,
  onOpenChange,
  vendors,
  defaultVendorId,
  autoAllocateOldestFirst,
  onSaved,
}: PaymentDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-3xl">
        {open ? (
          <PaymentFormBody
            key={defaultVendorId ?? "new"}
            onOpenChange={onOpenChange}
            vendors={vendors}
            defaultVendorId={defaultVendorId}
            autoAllocateOldestFirst={autoAllocateOldestFirst}
            onSaved={onSaved}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function PaymentFormBody({
  onOpenChange,
  vendors,
  defaultVendorId,
  autoAllocateOldestFirst,
  onSaved,
}: Omit<PaymentDialogProps, "open">) {
  const { toast } = useToast();
  const initialVendorId = defaultVendorId || vendors[0]?.id || "";
  const [vendorId, setVendorId] = useState(initialVendorId);
  const [paymentDate, setPaymentDate] = useState(todayDatePK());
  const [amount, setAmount] = useState("");
  const [method, setMethod] = useState<PaymentMethod>("Bank Transfer");
  const [reference, setReference] = useState("");
  const [notes, setNotes] = useState("");

  const [unpaidBills, setUnpaidBills] = useState<PurchaseBill[]>([]);
  const [loadingBills, setLoadingBills] = useState(Boolean(initialVendorId));
  const [allocMap, setAllocMap] = useState<Record<string, string>>({});

  const [attachmentId, setAttachmentId] = useState<string | null>(null);
  const [attachmentName, setAttachmentName] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!vendorId) return;
    let active = true;
    fetch(`/api/vendors/${encodeURIComponent(vendorId)}/unpaid-bills`)
      .then((r) => (r.ok ? r.json() : { bills: [] }))
      .then((d) => {
        if (!active) return;
        setUnpaidBills(d.bills || []);
        setAllocMap({});
      })
      .catch(() => {
        if (active) setUnpaidBills([]);
      })
      .finally(() => {
        if (active) setLoadingBills(false);
      });
    return () => {
      active = false;
    };
  }, [vendorId]);

  const selectedVendor = useMemo(
    () => vendors.find((v) => v.id === vendorId) ?? null,
    [vendors, vendorId]
  );

  const paymentAmountPaisa = useMemo(() => {
    const n = Number(amount);
    if (!Number.isFinite(n) || n <= 0) return 0;
    return Math.round(n * 100);
  }, [amount]);

  const totalAllocatedPaisa = useMemo(() => {
    return Object.values(allocMap).reduce((sum, val) => {
      const n = Number(val);
      if (!Number.isFinite(n) || n <= 0) return sum;
      return sum + Math.round(n * 100);
    }, 0);
  }, [allocMap]);

  const unallocatedAdvancePaisa = Math.max(0, paymentAmountPaisa - totalAllocatedPaisa);
  const exceedsPayment = totalAllocatedPaisa > paymentAmountPaisa;

  function handleAutoAllocate() {
    if (paymentAmountPaisa <= 0) return;
    const suggested = suggestOldestFirstAllocations(paymentAmountPaisa, unpaidBills);
    const next: Record<string, string> = {};
    for (const s of suggested) {
      next[s.purchaseBillId] = (s.allocatedPaisa / 100).toFixed(2);
    }
    setAllocMap(next);
  }

  async function handleReceiptUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    setError(null);
    try {
      const fd = new FormData();
      fd.append("file", file);
      fd.append("entityType", "payment");
      const res = await fetch("/api/attachments", { method: "POST", body: fd });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Receipt upload failed");
      } else {
        setAttachmentId(data.attachment.id);
        setAttachmentName(data.attachment.fileName);
      }
    } catch {
      setError("Failed to upload receipt");
    } finally {
      setUploading(false);
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);

    if (paymentAmountPaisa <= 0) {
      setError("Payment amount must be greater than zero");
      return;
    }
    if (exceedsPayment) {
      setError("Total allocated across bills cannot exceed payment amount");
      return;
    }

    const allocations: { purchaseBillId: string; allocatedAmount: number }[] = [];
    for (const bill of unpaidBills) {
      const rawVal = allocMap[bill.id];
      if (!rawVal || Number(rawVal) <= 0) continue;
      const allocPaisa = toPaisa(rawVal);
      if (allocPaisa > bill.remainingPaisa) {
        setError(
          `Allocation for ${bill.internalRef} exceeds its remaining balance (${formatPKRAbs(
            bill.remainingPaisa
          )})`
        );
        return;
      }
      allocations.push({
        purchaseBillId: bill.id,
        allocatedAmount: Number(rawVal),
      });
    }

    setSubmitting(true);
    try {
      const res = await fetch("/api/payments", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          vendorId,
          paymentDate,
          amount: Number(amount),
          method,
          reference: reference || null,
          notes: notes || null,
          attachmentId,
          allocations,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Failed to record payment");
        setSubmitting(false);
        return;
      }

      toast({
        variant: "success",
        title: `Posted ${data.payment.voucherNumber}`,
        description: `${formatPKRAbs(data.payment.amountPaisa)} recorded for ${data.payment.vendorName}.`,
      });
      onSaved(data.payment);
      onOpenChange(false);
    } catch {
      setError("Network error while recording payment");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <>
        <DialogHeader>
          <DialogTitle>Record Vendor Payment</DialogTitle>
          <DialogDescription>
            Allocate against one bill, split across multiple bills, or leave unallocated as vendor advance.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <Label htmlFor="pay-vendor">Vendor *</Label>
              <Select
                id="pay-vendor"
                required
                value={vendorId}
                onChange={(e) => {
                  const nextId = e.target.value;
                  setVendorId(nextId);
                  setAllocMap({});
                  if (nextId) {
                    setLoadingBills(true);
                  } else {
                    setUnpaidBills([]);
                    setLoadingBills(false);
                  }
                }}
              >
                <option value="">Select vendor...</option>
                {vendors.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.name} ({formatVendorBalance(v.currentBalancePaisa).shortLabel})
                  </option>
                ))}
              </Select>
              {selectedVendor ? (
                <div className="mt-1 text-[11px] text-slate-600">
                  Current Ledger Balance:{" "}
                  <span className="font-semibold">
                    {formatVendorBalance(selectedVendor.currentBalancePaisa).fullText}
                  </span>
                </div>
              ) : null}
            </div>
            <div>
              <Label htmlFor="pay-amt">Payment Amount (PKR) *</Label>
              <Input
                id="pay-amt"
                type="number"
                step="0.01"
                min="0.01"
                required
                placeholder="0.00"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
              />
            </div>
            <div>
              <Label htmlFor="pay-date">Payment Date *</Label>
              <Input
                id="pay-date"
                type="date"
                required
                value={paymentDate}
                onChange={(e) => setPaymentDate(e.target.value)}
              />
            </div>
            <div>
              <Label htmlFor="pay-method">Payment Method *</Label>
              <Select
                id="pay-method"
                value={method}
                onChange={(e) => setMethod(e.target.value as PaymentMethod)}
              >
                <option value="Cash">Cash</option>
                <option value="Bank Transfer">Bank Transfer</option>
                <option value="Cheque">Cheque</option>
                <option value="Online/Other">Online / Other (RAAST, Easypaisa, etc.)</option>
              </Select>
            </div>
            <div className="sm:col-span-2">
              <Label htmlFor="pay-ref">Reference / Cheque Number (Optional)</Label>
              <Input
                id="pay-ref"
                placeholder="e.g. HBL-TXN-98412 or CHQ-44510"
                value={reference}
                onChange={(e) => setReference(e.target.value)}
              />
            </div>
          </div>

          {/* Unpaid Bills Allocation Section */}
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="text-xs font-semibold text-slate-900">
                  Allocate to Unpaid Bills ({unpaidBills.length})
                </div>
                <div className="text-[11px] text-slate-500">
                  Leave allocations blank or partial to treat the remainder as on-account Vendor Advance.
                </div>
              </div>
              {unpaidBills.length > 0 && paymentAmountPaisa > 0 ? (
                <div className="flex gap-1.5">
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    onClick={handleAutoAllocate}
                  >
                    <Sparkles className="h-3.5 w-3.5" />{" "}
                    {autoAllocateOldestFirst ? "Auto-Allocate Oldest First" : "Suggest Split"}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => setAllocMap({})}
                  >
                    Clear
                  </Button>
                </div>
              ) : null}
            </div>

            {loadingBills ? (
              <div className="py-4 text-center text-xs text-slate-500">Loading unpaid bills...</div>
            ) : unpaidBills.length === 0 ? (
              <div className="rounded-lg border border-dashed border-slate-300 bg-white p-3 text-center text-xs text-slate-500">
                This vendor has no unpaid bills. The full payment will be recorded as{" "}
                <strong className="text-emerald-700">On-Account Vendor Advance</strong>.
              </div>
            ) : (
              <div className="max-h-56 overflow-y-auto rounded-lg border border-slate-200 bg-white">
                <table className="w-full text-left text-xs">
                  <thead className="sticky top-0 bg-slate-100 text-slate-700">
                    <tr>
                      <th className="px-3 py-2 font-semibold">Bill</th>
                      <th className="px-3 py-2 font-semibold">Date</th>
                      <th className="px-3 py-2 text-right font-semibold">Original</th>
                      <th className="px-3 py-2 text-right font-semibold">Paid</th>
                      <th className="px-3 py-2 text-right font-semibold">Remaining</th>
                      <th className="px-3 py-2 text-right font-semibold">Allocate (PKR)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {unpaidBills.map((b) => (
                      <tr key={b.id}>
                        <td className="px-3 py-2 font-medium text-slate-900">
                          {b.internalRef}
                          {b.vendorBillNumber ? (
                            <span className="ml-1 text-[11px] text-slate-500">
                              (#{b.vendorBillNumber})
                            </span>
                          ) : null}
                        </td>
                        <td className="px-3 py-2 text-slate-600">{formatDatePK(b.billDate)}</td>
                        <td className="px-3 py-2 text-right tabular-nums">
                          {formatPKRAbs(b.totalPaisa)}
                        </td>
                        <td className="px-3 py-2 text-right tabular-nums text-slate-500">
                          {formatPKRAbs(b.allocatedPaisa)}
                        </td>
                        <td className="px-3 py-2 text-right font-semibold tabular-nums text-slate-900">
                          {formatPKRAbs(b.remainingPaisa)}
                        </td>
                        <td className="px-3 py-1.5 text-right">
                          <div className="flex items-center justify-end gap-1">
                            <Input
                              type="number"
                              step="0.01"
                              min="0"
                              max={(b.remainingPaisa / 100).toFixed(2)}
                              placeholder="0.00"
                              className="h-7 w-28 text-right text-xs tabular-nums"
                              value={allocMap[b.id] || ""}
                              onChange={(e) =>
                                setAllocMap((prev) => ({ ...prev, [b.id]: e.target.value }))
                              }
                            />
                            <button
                              type="button"
                              onClick={() => {
                                const remainingCap = Math.max(
                                  0,
                                  paymentAmountPaisa -
                                    (totalAllocatedPaisa -
                                      Math.round((Number(allocMap[b.id]) || 0) * 100))
                                );
                                const fill =
                                  paymentAmountPaisa > 0
                                    ? Math.min(b.remainingPaisa, remainingCap)
                                    : b.remainingPaisa;
                                setAllocMap((prev) => ({
                                  ...prev,
                                  [b.id]: (fill / 100).toFixed(2),
                                }));
                              }}
                              className="rounded border border-slate-200 px-1.5 py-1 text-[10px] font-medium text-blue-700 hover:bg-blue-50"
                            >
                              Fill
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div>
                Allocated to Bills:{" "}
                <span
                  className={`font-bold tabular-nums ${
                    exceedsPayment ? "text-rose-700" : "text-slate-900"
                  }`}
                >
                  {formatPKRAbs(totalAllocatedPaisa)}
                </span>
              </div>
              <div>
                On-Account Vendor Advance:{" "}
                <span className="font-bold tabular-nums text-emerald-700">
                  {formatPKRAbs(unallocatedAdvancePaisa)}
                </span>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <Label htmlFor="pay-notes">Notes</Label>
              <Textarea
                id="pay-notes"
                placeholder="Payment memo or bank slip details"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
              />
            </div>
            <div>
              <Label>Optional Receipt Photo / PDF (Private Storage)</Label>
              <label className="flex h-[76px] cursor-pointer flex-col items-center justify-center rounded-lg border border-dashed border-slate-300 bg-slate-50 px-3 text-xs text-slate-600 hover:bg-slate-100">
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp,application/pdf"
                  className="hidden"
                  onChange={handleReceiptUpload}
                  disabled={uploading}
                />
                {uploading ? (
                  <span className="flex items-center gap-1.5">
                    <Loader2 className="h-4 w-4 animate-spin" /> Uploading...
                  </span>
                ) : attachmentName ? (
                  <span className="font-medium text-emerald-700">Attached: {attachmentName}</span>
                ) : (
                  <span className="flex items-center gap-1.5">
                    <Upload className="h-4 w-4" /> Upload receipt slip (optional)
                  </span>
                )}
              </label>
            </div>
          </div>

          {error ? (
            <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
              {error}
            </div>
          ) : null}

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={submitting || uploading || exceedsPayment}>
              {submitting ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" /> Posting Payment...
                </>
              ) : (
                "Post Payment & Generate Voucher"
              )}
            </Button>
          </div>
        </form>
      </>
  );
}

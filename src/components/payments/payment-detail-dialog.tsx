"use client";

import React, { useEffect, useState } from "react";
import { Download, Loader2, Printer, ShieldAlert } from "lucide-react";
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
import type { Payment } from "@/types/domain";

interface PaymentDetailDialogProps {
  paymentId: string | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onVoided?: () => void;
}

export function PaymentDetailDialog({
  paymentId,
  open,
  onOpenChange,
  onVoided,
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
}: {
  paymentId: string;
  onOpenChange: (open: boolean) => void;
  onVoided?: () => void;
}) {
  const { toast } = useToast();
  const [payment, setPayment] = useState<Payment | null>(null);
  const [loading, setLoading] = useState(true);
  const [showVoidBox, setShowVoidBox] = useState(false);
  const [voidReason, setVoidReason] = useState("");
  const [voiding, setVoiding] = useState(false);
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

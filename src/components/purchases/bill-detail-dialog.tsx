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
import { PurchaseBillDialog } from "@/components/purchases/purchase-bill-dialog";
import { formatDatePK, formatPKRAbs } from "@/lib/format";
import type { Organization, PurchaseBill, VendorCategory, VendorSummary } from "@/types/domain";

interface BillDetailDialogProps {
  billId: string | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onVoided?: () => void;
}

export function BillDetailDialog({
  billId,
  open,
  onOpenChange,
  onVoided,
}: BillDetailDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl">
        {open && billId ? (
          <BillDetailBody
            key={billId}
            billId={billId}
            onOpenChange={onOpenChange}
            onVoided={onVoided}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function BillDetailBody({
  billId,
  onOpenChange,
  onVoided,
}: {
  billId: string;
  onOpenChange: (open: boolean) => void;
  onVoided?: () => void;
}) {
  const { toast } = useToast();
  const [bill, setBill] = useState<PurchaseBill | null>(null);
  const [loading, setLoading] = useState(true);
  const [voiding, setVoiding] = useState(false);
  const [showVoidBox, setShowVoidBox] = useState(false);
  const [voidReason, setVoidReason] = useState("");
  const [error, setError] = useState<string | null>(null);

  const [editOpen, setEditOpen] = useState(false);
  const [editLoading, setEditLoading] = useState(false);
  const [editRefs, setEditRefs] = useState<{
    vendors: VendorSummary[];
    categories: VendorCategory[];
    organization: Organization;
  } | null>(null);

  useEffect(() => {
    let active = true;
    fetch(`/api/bills/${encodeURIComponent(billId)}`)
      .then((r) => r.json())
      .then((d) => {
        if (!active) return;
        if (d.error) setError(d.error);
        else setBill(d.bill);
      })
      .catch(() => {
        if (active) setError("Failed to load bill details");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [billId]);

  async function openEditBill() {
    if (editRefs) {
      setEditOpen(true);
      return;
    }
    setEditLoading(true);
    try {
      const [vRes, cRes, sRes] = await Promise.all([
        fetch("/api/vendors?pageSize=200"),
        fetch("/api/categories"),
        fetch("/api/settings"),
      ]);
      const [vd, cd, sd] = await Promise.all([vRes.json(), cRes.json(), sRes.json()]);
      setEditRefs({
        vendors: vd.items || [],
        categories: cd.categories || [],
        organization: sd.organization,
      });
      setEditOpen(true);
    } catch {
      toast({ variant: "error", title: "Unable to load edit metadata" });
    } finally {
      setEditLoading(false);
    }
  }

  async function openSignedAttachment(attachmentId: string) {
    const res = await fetch(`/api/attachments/${encodeURIComponent(attachmentId)}/signed-url`);
    const data = await res.json();
    if (res.ok && data.signedUrl) {
      window.open(data.signedUrl, "_blank", "noopener,noreferrer");
    } else {
      toast({
        variant: "error",
        title: "Cannot open attachment",
        description: data.error || "Failed to generate signed URL",
      });
    }
  }

  async function handleVoid(e: React.FormEvent) {
    e.preventDefault();
    if (!bill) return;
    setVoiding(true);
    setError(null);
    try {
      const res = await fetch(`/api/bills/${encodeURIComponent(bill.id)}/void`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason: voidReason }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Failed to void bill");
        setVoiding(false);
        return;
      }
      setBill(data.bill);
      setShowVoidBox(false);
      toast({
        variant: "success",
        title: `Voided ${bill.internalRef}`,
        description: "A reversal entry has been recorded in the vendor ledger.",
      });
      onVoided?.();
    } catch {
      setError("Network error while voiding bill");
    } finally {
      setVoiding(false);
    }
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle>Purchase Bill {bill ? bill.internalRef : ""}</DialogTitle>
        <DialogDescription>
          Download PDF, edit with audit trail, or void/reverse with reason.
        </DialogDescription>
      </DialogHeader>

      {loading ? (
        <div className="flex items-center justify-center py-10 text-sm text-slate-500">
          <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Loading bill...
        </div>
      ) : !bill ? (
        <div className="rounded-lg border border-rose-200 bg-rose-50 p-4 text-xs text-rose-700">
          {error || "Bill not found"}
        </div>
      ) : (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50 p-4">
            <div>
              <div className="text-sm font-bold text-slate-900">{bill.vendorName}</div>
              <div className="text-xs text-slate-600">
                Vendor Bill #: {bill.vendorBillNumber || "—"} • Bill Date: {formatDatePK(bill.billDate)}
                {bill.receivedDate ? ` • Received: ${formatDatePK(bill.receivedDate)}` : ""}
              </div>
              {bill.poNumber ? (
                <div className="mt-0.5 text-xs text-blue-700">Linked PO: {bill.poNumber}</div>
              ) : null}
            </div>
            <div className="text-right">
              <div className="flex items-center justify-end gap-1.5">
                <Badge variant={bill.status === "voided" ? "danger" : "success"}>
                  {bill.status.toUpperCase()}
                </Badge>
                {bill.isDemo ? <Badge variant="warning">DEMO DATA</Badge> : null}
              </div>
              <div className="mt-1 text-lg font-bold tabular-nums text-slate-900">
                {formatPKRAbs(bill.totalPaisa)}
              </div>
              {bill.status === "posted" ? (
                <div className="text-xs tabular-nums text-slate-600">
                  Paid: {formatPKRAbs(bill.allocatedPaisa)} • Remaining:{" "}
                  <span className="font-semibold text-slate-900">
                    {formatPKRAbs(bill.remainingPaisa)}
                  </span>
                </div>
              ) : null}
            </div>
          </div>

          {bill.mode === "itemized" && bill.items && bill.items.length > 0 ? (
            <div className="overflow-x-auto rounded-lg border border-slate-200">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-100 text-slate-700">
                  <tr>
                    <th className="px-3 py-2 font-semibold">Item</th>
                    <th className="px-3 py-2 font-semibold">Category</th>
                    <th className="px-3 py-2 text-right font-semibold">Qty</th>
                    <th className="px-3 py-2 text-right font-semibold">Rate</th>
                    <th className="px-3 py-2 text-right font-semibold">Total</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {bill.items.map((it) => (
                    <tr key={it.id}>
                      <td className="px-3 py-2 font-medium text-slate-900">{it.description}</td>
                      <td className="px-3 py-2 text-slate-600">{it.categoryName}</td>
                      <td className="px-3 py-2 text-right tabular-nums">
                        {it.quantity} {it.unit}
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums">
                        {formatPKRAbs(it.ratePaisa)}
                      </td>
                      <td className="px-3 py-2 text-right font-semibold tabular-nums">
                        {formatPKRAbs(it.lineTotalPaisa)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="rounded-lg border border-slate-200 p-3 text-xs text-slate-600">
              Mode: Simple Total Bill • Category: {bill.primaryCategoryName || "—"}
            </div>
          )}

          {bill.notes ? (
            <div className="text-xs text-slate-600">
              <span className="font-semibold text-slate-800">Notes:</span> {bill.notes}
            </div>
          ) : null}

          {bill.attachmentId ? (
            <div className="flex items-center justify-between rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs">
              <span>Private Attachment: {bill.attachmentFileName}</span>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => openSignedAttachment(bill.attachmentId!)}
              >
                <Download className="h-3.5 w-3.5" /> Signed Download
              </Button>
            </div>
          ) : null}

          {bill.status === "voided" ? (
            <div className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800">
              <strong>Voided:</strong> {bill.voidReason}
            </div>
          ) : null}

          {error ? (
            <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
              {error}
            </div>
          ) : null}

          {bill.status === "posted" && showVoidBox ? (
            <form
              onSubmit={handleVoid}
              className="space-y-3 rounded-xl border border-rose-200 bg-rose-50/70 p-4"
            >
              <div className="flex items-center gap-1.5 text-xs font-semibold text-rose-900">
                <ShieldAlert className="h-4 w-4 text-rose-600" />
                Void &amp; Reverse Purchase Bill
              </div>
              <div>
                <Label htmlFor="void-bill-reason">
                  Mandatory Reason (Logged in Audit History) *
                </Label>
                <Input
                  id="void-bill-reason"
                  required
                  minLength={5}
                  placeholder="e.g. Duplicate entry of supplier invoice #123"
                  value={voidReason}
                  onChange={(e) => setVoidReason(e.target.value)}
                />
              </div>
              <div className="flex justify-end gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setShowVoidBox(false)}
                >
                  Cancel
                </Button>
                <Button type="submit" variant="destructive" size="sm" disabled={voiding}>
                  {voiding ? "Voiding..." : "Confirm Void & Reversal"}
                </Button>
              </div>
            </form>
          ) : null}

          <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() =>
                  window.open(
                    `/api/bills/${encodeURIComponent(bill.id)}/pdf`,
                    "_blank",
                    "noopener,noreferrer"
                  )
                }
              >
                <Printer className="h-3.5 w-3.5" /> Printable Bill PDF
              </Button>
              {bill.status === "posted" && !showVoidBox ? (
                <>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={editLoading}
                    onClick={openEditBill}
                  >
                    <Edit3 className="h-3.5 w-3.5" />{" "}
                    {editLoading ? "Loading..." : "Edit Bill"}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="text-rose-700 hover:bg-rose-50"
                    onClick={() => setShowVoidBox(true)}
                  >
                    Void / Reverse Bill
                  </Button>
                </>
              ) : null}
            </div>
            <Button type="button" variant="secondary" onClick={() => onOpenChange(false)}>
              Close
            </Button>
          </div>
        </div>
      )}

      {bill && editRefs ? (
        <PurchaseBillDialog
          open={editOpen}
          onOpenChange={setEditOpen}
          vendors={editRefs.vendors}
          categories={editRefs.categories}
          enablePurchaseOrders={editRefs.organization.preferences.enablePurchaseOrders}
          requireVendorBillNumber={editRefs.organization.preferences.requireVendorBillNumber}
          initialBill={bill}
          onSaved={(updated) => {
            setBill(updated);
            onVoided?.();
          }}
        />
      ) : null}
    </>
  );
}

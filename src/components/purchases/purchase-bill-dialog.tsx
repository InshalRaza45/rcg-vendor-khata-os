"use client";

import React, { useEffect, useMemo, useState } from "react";
import { Loader2, Plus, Trash2, Upload } from "lucide-react";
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
import { formatPKRAbs, todayDatePK } from "@/lib/format";
import type {
  ItemUnit,
  PurchaseBill,
  PurchaseOrder,
  VendorCategory,
  VendorSummary,
} from "@/types/domain";

interface BillItemDraft {
  description: string;
  categoryId: string;
  quantity: string;
  unit: ItemUnit;
  rate: string;
  poItemId?: string | null;
}

interface PurchaseBillDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  vendors: VendorSummary[];
  categories: VendorCategory[];
  defaultVendorId?: string;
  enablePurchaseOrders: boolean;
  requireVendorBillNumber: boolean;
  initialBill?: PurchaseBill | null;
  onSaved: (bill: PurchaseBill) => void;
}

function sanitizeDecimalInput(raw: string): string {
  const cleaned = raw.replace(/[^0-9.]/g, "");
  const dotIdx = cleaned.indexOf(".");
  if (dotIdx === -1) return cleaned;
  return cleaned.slice(0, dotIdx + 1) + cleaned.slice(dotIdx + 1).replace(/\./g, "");
}

export function PurchaseBillDialog({
  open,
  onOpenChange,
  vendors,
  categories,
  defaultVendorId,
  enablePurchaseOrders,
  requireVendorBillNumber,
  initialBill,
  onSaved,
}: PurchaseBillDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-4xl">
        {open ? (
          <PurchaseBillBody
            key={initialBill?.id ?? defaultVendorId ?? "new"}
            onOpenChange={onOpenChange}
            vendors={vendors}
            categories={categories}
            defaultVendorId={defaultVendorId}
            enablePurchaseOrders={enablePurchaseOrders}
            requireVendorBillNumber={requireVendorBillNumber}
            initialBill={initialBill}
            onSaved={onSaved}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function PurchaseBillBody({
  onOpenChange,
  vendors,
  categories,
  defaultVendorId,
  enablePurchaseOrders,
  requireVendorBillNumber,
  initialBill,
  onSaved,
}: Omit<PurchaseBillDialogProps, "open">) {
  const { toast } = useToast();
  const isEdit = Boolean(initialBill);
  const initialVendorId = initialBill?.vendorId || defaultVendorId || vendors[0]?.id || "";
  const initialVendor = vendors.find((x) => x.id === initialVendorId);
  const initialCatId =
    initialBill?.primaryCategoryId ||
    initialVendor?.categories[0]?.id ||
    categories[0]?.id ||
    "";

  const [vendorId, setVendorId] = useState(initialVendorId);
  const [vendorBillNumber, setVendorBillNumber] = useState(initialBill?.vendorBillNumber || "");
  const [billDate, setBillDate] = useState(initialBill?.billDate || todayDatePK());
  const [receivedDate, setReceivedDate] = useState(initialBill?.receivedDate || "");
  const [mode, setMode] = useState<"simple" | "itemized">(initialBill?.mode || "simple");
  const [totalAmount, setTotalAmount] = useState(
    initialBill && initialBill.mode === "simple"
      ? (initialBill.totalPaisa / 100).toFixed(2)
      : ""
  );
  const [primaryCategoryId, setPrimaryCategoryId] = useState(initialCatId);
  const [poId, setPoId] = useState(initialBill?.poId || "");
  const [notes, setNotes] = useState(initialBill?.notes || "");
  const [editReason, setEditReason] = useState("");
  const [items, setItems] = useState<BillItemDraft[]>(() => {
    if (initialBill && initialBill.mode === "itemized" && initialBill.items && initialBill.items.length > 0) {
      return initialBill.items.map((it) => ({
        description: it.description,
        categoryId: it.categoryId,
        quantity: String(it.quantity),
        unit: it.unit,
        rate: (it.ratePaisa / 100).toString(),
        poItemId: it.poItemId,
      }));
    }
    return [
      {
        description: "",
        categoryId: initialCatId,
        quantity: "1",
        unit: "kg",
        rate: "",
        poItemId: null,
      },
    ];
  });
  const [vendorPOs, setVendorPOs] = useState<PurchaseOrder[]>([]);

  const [attachmentId, setAttachmentId] = useState<string | null>(initialBill?.attachmentId || null);
  const [attachmentName, setAttachmentName] = useState<string | null>(
    initialBill?.attachmentFileName || null
  );
  const [uploading, setUploading] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!vendorId || !enablePurchaseOrders) return;
    let active = true;
    fetch(`/api/purchase-orders?vendorId=${encodeURIComponent(vendorId)}`)
      .then((r) => (r.ok ? r.json() : { purchaseOrders: [] }))
      .then((d) => {
        if (active) setVendorPOs(d.purchaseOrders || []);
      })
      .catch(() => {
        if (active) setVendorPOs([]);
      });
    return () => {
      active = false;
    };
  }, [vendorId, enablePurchaseOrders]);

  const selectedPO = useMemo(
    () => vendorPOs.find((p) => p.id === poId) ?? null,
    [vendorPOs, poId]
  );

  const itemizedTotalPaisa = useMemo(() => {
    return items.reduce((sum, it) => {
      const q = Number(it.quantity);
      const r = Number(it.rate);
      if (!Number.isFinite(q) || !Number.isFinite(r) || q <= 0 || r < 0) return sum;
      return sum + Math.round(q * Math.round(r * 100));
    }, 0);
  }, [items]);

  async function handleFileUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    setError(null);
    try {
      const fd = new FormData();
      fd.append("file", file);
      fd.append("entityType", "purchase_bill");
      const res = await fetch("/api/attachments", { method: "POST", body: fd });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Attachment upload failed");
      } else {
        setAttachmentId(data.attachment.id);
        setAttachmentName(data.attachment.fileName);
        toast({
          variant: "success",
          title: "Bill attachment uploaded",
          description: data.attachment.fileName,
        });
      }
    } catch {
      setError("Failed to upload bill attachment");
    } finally {
      setUploading(false);
    }
  }

  function applyPOItems(po: PurchaseOrder) {
    if (!po.items || po.items.length === 0) return;
    setMode("itemized");
    setItems(
      po.items.map((pi) => ({
        description: pi.description,
        categoryId: pi.categoryId || categories[0]?.id || "",
        quantity: String(Math.max(1, pi.orderedQty - (pi.receivedQty || 0))),
        unit: pi.unit,
        rate: String(pi.estimatedRatePaisa / 100),
        poItemId: pi.id,
      }))
    );
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);

    if (mode === "simple") {
      const amt = Number(totalAmount);
      if (!Number.isFinite(amt) || amt <= 0) {
        setError("Total bill amount must be greater than zero");
        return;
      }
    } else {
      for (let i = 0; i < items.length; i++) {
        const it = items[i];
        const qty = Number(it.quantity);
        const rate = Number(it.rate);
        if (!it.description.trim()) {
          setError(`Row ${i + 1}: Item description is required`);
          return;
        }
        if (!Number.isFinite(qty) || qty <= 0) {
          setError(`Row ${i + 1}: Enter a valid positive quantity (e.g. 10, 125, 2.75)`);
          return;
        }
        if (!Number.isFinite(rate) || rate < 0 || it.rate.trim() === "") {
          setError(`Row ${i + 1}: Enter a valid unit rate (>= 0)`);
          return;
        }
      }
      if (itemizedTotalPaisa <= 0) {
        setError("Itemized bill total must be greater than zero");
        return;
      }
    }

    if (isEdit && editReason.trim().length < 5) {
      setError("Provide a clear reason (at least 5 characters) for editing this posted bill");
      return;
    }

    setSubmitting(true);
    try {
      const basePayload =
        mode === "simple"
          ? {
              vendorBillNumber: vendorBillNumber || null,
              billDate,
              receivedDate: receivedDate || null,
              mode: "simple" as const,
              totalAmount: Number(totalAmount),
              primaryCategoryId,
              poId: poId || null,
              notes: notes || null,
              attachmentId,
            }
          : {
              vendorBillNumber: vendorBillNumber || null,
              billDate,
              receivedDate: receivedDate || null,
              mode: "itemized" as const,
              primaryCategoryId: items[0]?.categoryId || primaryCategoryId,
              poId: poId || null,
              notes: notes || null,
              attachmentId,
              items: items.map((it) => ({
                description: it.description,
                categoryId: it.categoryId,
                quantity: Number(it.quantity),
                unit: it.unit,
                rate: Number(it.rate),
                poItemId: it.poItemId || null,
              })),
            };

      const url = isEdit ? `/api/bills/${encodeURIComponent(initialBill!.id)}` : "/api/bills";
      const method = isEdit ? "PATCH" : "POST";
      const payload = isEdit
        ? { ...basePayload, reason: editReason.trim() }
        : { vendorId, ...basePayload };

      const res = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || `Failed to ${isEdit ? "update" : "post"} purchase bill`);
        setSubmitting(false);
        return;
      }

      toast({
        variant: "success",
        title: isEdit ? `Updated ${data.bill.internalRef}` : `Posted ${data.bill.internalRef}`,
        description: `${data.bill.vendorName} • ${formatPKRAbs(data.bill.totalPaisa)} ${
          isEdit ? "updated with audit trail." : "added to ledger."
        }`,
      });
      onSaved(data.bill);
      onOpenChange(false);
    } catch {
      setError("Network error while saving purchase bill");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle>
          {isEdit ? `Edit Purchase Bill ${initialBill!.internalRef}` : "Record Purchase Bill"}
        </DialogTitle>
        <DialogDescription>
          {isEdit
            ? "Edits are logged in the audit trail. Any change in bill total appends a ledger adjustment entry without altering prior history."
            : "New bills append atomically to the vendor khata ledger and never overwrite prior bills."}
        </DialogDescription>
      </DialogHeader>

      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <Label htmlFor="pb-vendor">Vendor *</Label>
            <Select
              id="pb-vendor"
              required
              disabled={isEdit}
              value={vendorId}
              onChange={(e) => {
                const nextId = e.target.value;
                setVendorId(nextId);
                setPoId("");
                const v = vendors.find((x) => x.id === nextId);
                if (v?.categories[0]) {
                  setPrimaryCategoryId(v.categories[0].id);
                }
              }}
            >
              <option value="">Select vendor...</option>
              {vendors
                .filter((v) => v.status === "active" || v.id === vendorId)
                .map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.name} ({v.categories.map((c) => c.name).join(", ")})
                  </option>
                ))}
            </Select>
          </div>
          <div>
            <Label htmlFor="pb-vno">
              Vendor Bill Number {requireVendorBillNumber ? "*" : "(Optional)"}
            </Label>
            <Input
              id="pb-vno"
              required={requireVendorBillNumber}
              placeholder="Supplier invoice / challan #"
              value={vendorBillNumber}
              onChange={(e) => setVendorBillNumber(e.target.value)}
            />
          </div>
          <div>
            <Label htmlFor="pb-date">Bill Date *</Label>
            <Input
              id="pb-date"
              type="date"
              required
              value={billDate}
              onChange={(e) => setBillDate(e.target.value)}
            />
          </div>
          <div>
            <Label htmlFor="pb-rec">Received Date (If Different)</Label>
            <Input
              id="pb-rec"
              type="date"
              value={receivedDate}
              onChange={(e) => setReceivedDate(e.target.value)}
            />
          </div>
        </div>

        {enablePurchaseOrders && vendorPOs.length > 0 ? (
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
            <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
              <div className="flex-1">
                <Label htmlFor="pb-po">Optional Purchase Order Reference (Never Mandatory)</Label>
                <Select id="pb-po" value={poId} onChange={(e) => setPoId(e.target.value)}>
                  <option value="">No PO (Direct Delivery / Walk-in)</option>
                  {vendorPOs.map((po) => (
                    <option key={po.id} value={po.id}>
                      {po.poNumber} ({po.status.toUpperCase()} • {po.orderDate})
                    </option>
                  ))}
                </Select>
              </div>
              {selectedPO && !isEdit ? (
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => applyPOItems(selectedPO)}
                >
                  Load PO Items
                </Button>
              ) : null}
            </div>
            {selectedPO && selectedPO.items ? (
              <div className="mt-2 space-y-1 text-xs text-slate-600">
                {selectedPO.items.map((pi) => (
                  <div key={pi.id} className="flex justify-between">
                    <span>{pi.description}</span>
                    <span className="tabular-nums">
                      Ordered: {pi.orderedQty} {pi.unit} | Previously Received: {pi.receivedQty || 0}{" "}
                      {pi.unit}
                    </span>
                  </div>
                ))}
              </div>
            ) : null}
          </div>
        ) : null}

        {/* Mode Toggle */}
        <div className="flex items-center gap-2 rounded-lg bg-slate-100 p-1">
          <button
            type="button"
            onClick={() => setMode("simple")}
            className={`flex-1 rounded-md py-1.5 text-xs font-semibold transition ${
              mode === "simple" ? "bg-white text-blue-700 shadow-xs" : "text-slate-600"
            }`}
          >
            Simple Bill (Total Amount Only)
          </button>
          <button
            type="button"
            onClick={() => setMode("itemized")}
            className={`flex-1 rounded-md py-1.5 text-xs font-semibold transition ${
              mode === "itemized" ? "bg-white text-blue-700 shadow-xs" : "text-slate-600"
            }`}
          >
            Itemized Bill (Multiple Items / Qty / Rate)
          </button>
        </div>

        {mode === "simple" ? (
          <div className="grid grid-cols-1 gap-3 rounded-xl border border-slate-200 p-4 sm:grid-cols-2">
            <div>
              <Label htmlFor="pb-total">Total Bill Amount (PKR) *</Label>
              <Input
                id="pb-total"
                type="text"
                inputMode="decimal"
                required
                placeholder="e.g. 45000.00"
                value={totalAmount}
                onChange={(e) => setTotalAmount(sanitizeDecimalInput(e.target.value))}
              />
            </div>
            <div>
              <Label htmlFor="pb-cat">Category *</Label>
              <Select
                id="pb-cat"
                required
                value={primaryCategoryId}
                onChange={(e) => setPrimaryCategoryId(e.target.value)}
              >
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </Select>
            </div>
          </div>
        ) : (
          <div className="space-y-3 rounded-xl border border-slate-200 p-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-700">
                Bill Line Items ({items.length})
              </span>
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={() =>
                  setItems((prev) => [
                    ...prev,
                    {
                      description: "",
                      categoryId: primaryCategoryId || categories[0]?.id || "",
                      quantity: "1",
                      unit: "kg",
                      rate: "",
                    },
                  ])
                }
              >
                <Plus className="h-3.5 w-3.5" /> Add Item Row
              </Button>
            </div>

            <div className="space-y-2.5">
              {items.map((it, idx) => {
                const qty = Number(it.quantity) || 0;
                const rate = Number(it.rate) || 0;
                const linePaisa =
                  qty > 0 && rate >= 0 ? Math.round(qty * Math.round(rate * 100)) : 0;
                return (
                  <div
                    key={idx}
                    className="grid grid-cols-12 items-end gap-2.5 rounded-lg border border-slate-200/80 bg-slate-50 p-2.5"
                  >
                    <div className="col-span-12 md:col-span-4">
                      <Label htmlFor={`item-desc-${idx}`}>Description *</Label>
                      <Input
                        id={`item-desc-${idx}`}
                        required
                        placeholder="Material / item"
                        value={it.description}
                        onChange={(e) =>
                          setItems((prev) =>
                            prev.map((row, i) =>
                              i === idx ? { ...row, description: e.target.value } : row
                            )
                          )
                        }
                      />
                    </div>
                    <div className="col-span-6 sm:col-span-4 md:col-span-2">
                      <Label htmlFor={`item-cat-${idx}`}>Category</Label>
                      <Select
                        id={`item-cat-${idx}`}
                        value={it.categoryId}
                        onChange={(e) =>
                          setItems((prev) =>
                            prev.map((row, i) =>
                              i === idx ? { ...row, categoryId: e.target.value } : row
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
                    <div className="col-span-6 sm:col-span-4 md:col-span-2">
                      <Label htmlFor={`item-qty-${idx}`}>Qty *</Label>
                      <Input
                        id={`item-qty-${idx}`}
                        type="text"
                        inputMode="decimal"
                        required
                        placeholder="e.g. 125 or 10.25"
                        className="px-2 text-right tabular-nums"
                        value={it.quantity}
                        onChange={(e) => {
                          const nextVal = sanitizeDecimalInput(e.target.value);
                          setItems((prev) =>
                            prev.map((row, i) =>
                              i === idx ? { ...row, quantity: nextVal } : row
                            )
                          );
                        }}
                      />
                    </div>
                    <div className="col-span-4 sm:col-span-2 md:col-span-1">
                      <Label htmlFor={`item-unit-${idx}`}>Unit</Label>
                      <Select
                        id={`item-unit-${idx}`}
                        className="px-1.5"
                        value={it.unit}
                        onChange={(e) =>
                          setItems((prev) =>
                            prev.map((row, i) =>
                              i === idx ? { ...row, unit: e.target.value as ItemUnit } : row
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
                    <div className="col-span-8 sm:col-span-4 md:col-span-2">
                      <Label htmlFor={`item-rate-${idx}`}>Rate (PKR) *</Label>
                      <Input
                        id={`item-rate-${idx}`}
                        type="text"
                        inputMode="decimal"
                        required
                        placeholder="0.00"
                        className="px-2 text-right tabular-nums"
                        value={it.rate}
                        onChange={(e) => {
                          const nextVal = sanitizeDecimalInput(e.target.value);
                          setItems((prev) =>
                            prev.map((row, i) =>
                              i === idx ? { ...row, rate: nextVal } : row
                            )
                          );
                        }}
                      />
                    </div>
                    <div className="col-span-12 sm:col-span-4 md:col-span-1 flex items-center justify-between md:justify-end gap-1 pb-1">
                      <div className="text-right text-xs font-semibold tabular-nums text-slate-800 md:hidden">
                        Line: {formatPKRAbs(linePaisa)}
                      </div>
                      {items.length > 1 ? (
                        <button
                          type="button"
                          onClick={() => setItems((prev) => prev.filter((_, i) => i !== idx))}
                          className="rounded p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                          title="Remove row"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      ) : (
                        <span className="hidden md:inline text-[10px] text-slate-400">#1</span>
                      )}
                    </div>
                    <div className="hidden md:flex col-span-12 justify-end border-t border-slate-200/70 pt-1 text-[11px] text-slate-600">
                      Line Total ({qty || 0} {it.unit} × Rs. {rate || 0}):{" "}
                      <span className="ml-1.5 font-semibold tabular-nums text-slate-900">
                        {formatPKRAbs(linePaisa)}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="flex items-center justify-end border-t border-slate-200 pt-2 text-sm font-bold text-slate-900">
              Calculated Bill Total:{" "}
              <span className="ml-2 tabular-nums text-blue-700">
                {formatPKRAbs(itemizedTotalPaisa)}
              </span>
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <Label htmlFor="pb-notes">Notes</Label>
            <Textarea
              id="pb-notes"
              placeholder="Lot number, delivery note, quality remarks..."
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
            />
          </div>
          <div>
            <Label>Bill Photo / PDF Attachment (Private Storage, Max 10 MB)</Label>
            <label className="flex h-[76px] cursor-pointer flex-col items-center justify-center rounded-lg border border-dashed border-slate-300 bg-slate-50 px-3 text-xs text-slate-600 hover:bg-slate-100">
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp,application/pdf"
                className="hidden"
                onChange={handleFileUpload}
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
                  <Upload className="h-4 w-4" /> Click to upload bill photo or PDF
                </span>
              )}
            </label>
          </div>
        </div>

        {isEdit ? (
          <div className="rounded-xl border border-amber-200 bg-amber-50 p-3">
            <Label htmlFor="pb-edit-reason">
              Reason for Editing Posted Bill (Logged in Audit History) *
            </Label>
            <Input
              id="pb-edit-reason"
              required
              minLength={5}
              placeholder="e.g. Corrected delivered fabric quantity from 100 kg to 125 kg per mill slip"
              value={editReason}
              onChange={(e) => setEditReason(e.target.value)}
            />
          </div>
        ) : null}

        {error ? (
          <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
            {error}
          </div>
        ) : null}

        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button type="submit" disabled={submitting || uploading}>
            {submitting ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />{" "}
                {isEdit ? "Saving Changes..." : "Posting Bill..."}
              </>
            ) : isEdit ? (
              "Save Bill Changes"
            ) : (
              "Post Purchase Bill"
            )}
          </Button>
        </div>
      </form>
    </>
  );
}

"use client";

import React, { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, Loader2 } from "lucide-react";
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
import { todayDatePK } from "@/lib/format";
import type { Vendor, VendorCategory, VendorSummary } from "@/types/domain";

interface VendorFormDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  categories: VendorCategory[];
  allowMultipleCategories: boolean;
  initialVendor?: VendorSummary | null;
  onSaved: (vendor: VendorSummary) => void;
}

export function VendorFormDialog({
  open,
  onOpenChange,
  categories,
  allowMultipleCategories,
  initialVendor,
  onSaved,
}: VendorFormDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-xl">
        {open ? (
          <VendorFormBody
            key={initialVendor?.id ?? "new"}
            onOpenChange={onOpenChange}
            categories={categories}
            allowMultipleCategories={allowMultipleCategories}
            initialVendor={initialVendor}
            onSaved={onSaved}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}

function VendorFormBody({
  onOpenChange,
  categories,
  allowMultipleCategories,
  initialVendor,
  onSaved,
}: Omit<VendorFormDialogProps, "open">) {
  const { toast } = useToast();
  const router = useRouter();
  const isEdit = Boolean(initialVendor);

  const [name, setName] = useState(initialVendor?.name ?? "");
  const [phone, setPhone] = useState(initialVendor?.phone ?? "");
  const [company, setCompany] = useState(initialVendor?.company ?? "");
  const [address, setAddress] = useState(initialVendor?.address ?? "");
  const [notes, setNotes] = useState(initialVendor?.notes ?? "");
  const [status, setStatus] = useState<"active" | "inactive">(
    initialVendor?.status ?? "active"
  );
  const [categoryIds, setCategoryIds] = useState<string[]>(
    initialVendor
      ? initialVendor.categories.map((c) => c.id)
      : categories[0]
      ? [categories[0].id]
      : []
  );

  const [includeOpening, setIncludeOpening] = useState(false);
  const [openingAmount, setOpeningAmount] = useState("");
  const [openingType, setOpeningType] = useState<"payable" | "advance">("payable");
  const [openingDate, setOpeningDate] = useState(todayDatePK());
  const [openingNote, setOpeningNote] = useState("");

  const [duplicates, setDuplicates] = useState<Vendor[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [openAfterSave, setOpenAfterSave] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Check duplicate vendor warning
  useEffect(() => {
    if (name.trim().length < 3 && phone.trim().length < 6) {
      return;
    }
    const timer = setTimeout(async () => {
      try {
        const qs = new URLSearchParams({ name: name.trim(), phone: phone.trim() });
        if (initialVendor) qs.set("excludeVendorId", initialVendor.id);
        const res = await fetch(`/api/vendors/duplicates?${qs.toString()}`);
        if (res.ok) {
          const data = await res.json();
          setDuplicates(data.duplicates || []);
        }
      } catch {
        // ignore
      }
    }, 250);
    return () => clearTimeout(timer);
  }, [name, phone, initialVendor]);

  function toggleCategory(id: string) {
    if (!allowMultipleCategories) {
      setCategoryIds([id]);
      return;
    }
    setCategoryIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (categoryIds.length === 0) {
      setError("Select at least one category");
      return;
    }
    setSubmitting(true);
    try {
      const url = isEdit ? `/api/vendors/${initialVendor!.id}` : "/api/vendors";
      const method = isEdit ? "PATCH" : "POST";
      const payload = isEdit
        ? { name, phone, company, address, notes, status, categoryIds }
        : {
            name,
            phone,
            company,
            address,
            notes,
            status,
            categoryIds,
            openingBalance:
              includeOpening && Number(openingAmount) > 0
                ? {
                    amount: Number(openingAmount),
                    balanceType: openingType,
                    effectiveDate: openingDate,
                    note: openingNote,
                  }
                : null,
          };

      const res = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Failed to save vendor");
        setSubmitting(false);
        return;
      }

      toast({
        variant: "success",
        title: isEdit ? "Vendor updated" : "Vendor created",
        description: `${data.vendor.name} saved to supplier directory.`,
      });
      onSaved(data.vendor);
      onOpenChange(false);
      if (!isEdit && openAfterSave && data.vendor?.id) {
        router.push(`/vendors/${data.vendor.id}`);
      }
    } catch {
      setError("Network error while saving vendor");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <>
        <DialogHeader>
          <DialogTitle>{isEdit ? "Edit Vendor Profile" : "Add New Vendor"}</DialogTitle>
          <DialogDescription>
            {isEdit
              ? "Update supplier contact details and supplied categories."
              : "Create a supplier khata account with optional opening balance."}
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="space-y-4">
          {duplicates.length > 0 ? (
            <div className="flex items-start gap-2.5 rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
              <div>
                <div className="font-semibold">Possible duplicate vendor found:</div>
                <ul className="mt-1 list-disc pl-4">
                  {duplicates.map((d) => (
                    <li key={d.id}>
                      {d.name} {d.phone ? `(${d.phone})` : ""} — {d.company || "No company"}
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          ) : null}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <Label htmlFor="v-name">Vendor Name *</Label>
              <Input
                id="v-name"
                required
                placeholder="e.g. Al-Madina Fabrics"
                value={name}
                onChange={(e) => {
                  const val = e.target.value;
                  setName(val);
                  if (val.trim().length < 3 && phone.trim().length < 6) setDuplicates([]);
                }}
              />
            </div>
            <div>
              <Label htmlFor="v-phone">Phone Number</Label>
              <Input
                id="v-phone"
                placeholder="e.g. 0300-0001001"
                value={phone}
                onChange={(e) => {
                  const val = e.target.value;
                  setPhone(val);
                  if (name.trim().length < 3 && val.trim().length < 6) setDuplicates([]);
                }}
              />
            </div>
            <div>
              <Label htmlFor="v-company">Company / Shop Name</Label>
              <Input
                id="v-company"
                placeholder="Optional"
                value={company}
                onChange={(e) => setCompany(e.target.value)}
              />
            </div>
            <div>
              <Label htmlFor="v-status">Status</Label>
              <Select
                id="v-status"
                value={status}
                onChange={(e) => setStatus(e.target.value as "active" | "inactive")}
              >
                <option value="active">Active</option>
                <option value="inactive">Inactive</option>
              </Select>
            </div>
          </div>

          <div>
            <Label htmlFor="v-address">Address</Label>
            <Input
              id="v-address"
              placeholder="Market / Industrial Estate address"
              value={address}
              onChange={(e) => setAddress(e.target.value)}
            />
          </div>

          <div>
            <Label>
              Supplied Categories *{" "}
              <span className="font-normal text-slate-500">
                ({allowMultipleCategories ? "select one or more" : "single category mode"})
              </span>
            </Label>
            <div className="flex flex-wrap gap-2">
              {categories.map((c) => {
                const selected = categoryIds.includes(c.id);
                return (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => toggleCategory(c.id)}
                    className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition ${
                      selected
                        ? "border-blue-600 bg-blue-50 text-blue-800"
                        : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                    }`}
                  >
                    {c.name}
                  </button>
                );
              })}
            </div>
          </div>

          {!isEdit ? (
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5">
              <label className="flex items-center gap-2 text-xs font-semibold text-slate-800 cursor-pointer">
                <input
                  type="checkbox"
                  checked={includeOpening}
                  onChange={(e) => setIncludeOpening(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-300 text-blue-600"
                />
                Set Manual Opening Balance (from paper register)
              </label>
              {includeOpening ? (
                <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <div>
                    <Label htmlFor="ob-amt">Amount (PKR)</Label>
                    <Input
                      id="ob-amt"
                      type="number"
                      step="0.01"
                      min="0"
                      placeholder="0.00"
                      value={openingAmount}
                      onChange={(e) => setOpeningAmount(e.target.value)}
                    />
                  </div>
                  <div>
                    <Label htmlFor="ob-type">Balance Type</Label>
                    <Select
                      id="ob-type"
                      value={openingType}
                      onChange={(e) => setOpeningType(e.target.value as "payable" | "advance")}
                    >
                      <option value="payable">Payable to Vendor</option>
                      <option value="advance">Vendor Advance / Credit</option>
                    </Select>
                  </div>
                  <div>
                    <Label htmlFor="ob-date">Effective Date</Label>
                    <Input
                      id="ob-date"
                      type="date"
                      value={openingDate}
                      onChange={(e) => setOpeningDate(e.target.value)}
                    />
                  </div>
                  <div className="sm:col-span-3">
                    <Label htmlFor="ob-note">Opening Note</Label>
                    <Input
                      id="ob-note"
                      placeholder="e.g. Carried forward from Register Page 14"
                      value={openingNote}
                      onChange={(e) => setOpeningNote(e.target.value)}
                    />
                  </div>
                </div>
              ) : null}
            </div>
          ) : null}

          <div>
            <Label htmlFor="v-notes">Notes</Label>
            <Textarea
              id="v-notes"
              placeholder="Optional payment terms or supplier notes"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
            />
          </div>

          {error ? (
            <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
              {error}
            </div>
          ) : null}

          <div className="flex flex-wrap justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            {!isEdit ? (
              <Button
                type="submit"
                variant="secondary"
                disabled={submitting}
                onClick={() => setOpenAfterSave(true)}
              >
                Create &amp; Open Khata
              </Button>
            ) : null}
            <Button type="submit" disabled={submitting} onClick={() => setOpenAfterSave(false)}>
              {submitting ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" /> Saving...
                </>
              ) : isEdit ? (
                "Save Changes"
              ) : (
                "Create Vendor"
              )}
            </Button>
          </div>
        </form>
      </>
  );
}

import type { BalanceType, LedgerEntry } from "@/types/domain";

/**
 * Converts a PKR amount (number or numeric string) into exact integer paisa.
 * Throws if invalid or negative when allowNegative is false.
 */
export function toPaisa(
  input: number | string,
  options: { allowNegative?: boolean } = {}
): number {
  const raw = typeof input === "string" ? input.replace(/,/g, "").trim() : input;
  const num = typeof raw === "string" ? Number(raw) : raw;
  if (!Number.isFinite(num)) {
    throw new Error("Invalid monetary amount");
  }
  const paisa = Math.round(num * 100);
  if (!options.allowNegative && paisa < 0) {
    throw new Error("Amount cannot be negative");
  }
  return paisa;
}

export function fromPaisa(paisa: number): number {
  return Math.round(paisa) / 100;
}

export function calculateItemLineTotalPaisa(quantity: number, ratePaisa: number): number {
  if (!Number.isFinite(quantity) || quantity <= 0) {
    throw new Error("Quantity must be greater than zero");
  }
  if (!Number.isFinite(ratePaisa) || ratePaisa < 0) {
    throw new Error("Rate cannot be negative");
  }
  return Math.round(quantity * ratePaisa);
}

export function calculateBillTotalPaisa(
  items: Array<{ quantity: number; ratePaisa: number }>
): number {
  if (items.length === 0) {
    throw new Error("Itemized bill requires at least one item");
  }
  return items.reduce(
    (sum, item) => sum + calculateItemLineTotalPaisa(item.quantity, item.ratePaisa),
    0
  );
}

export function signedOpeningBalancePaisa(
  amountPaisa: number,
  balanceType: BalanceType
): number {
  const safe = Math.max(0, Math.round(amountPaisa));
  return balanceType === "advance" ? -safe : safe;
}

export interface AllocationCandidate {
  purchaseBillId: string;
  allocatedPaisa: number;
  billRemainingPaisa: number;
}

export interface ValidatedAllocationsResult {
  totalAllocatedPaisa: number;
  unallocatedAdvancePaisa: number;
  normalizedAllocations: { purchaseBillId: string; allocatedPaisa: number }[];
}

/**
 * Validates payment allocations against payment amount and each bill's remaining outstanding.
 * - No allocation may be <= 0
 * - Sum of allocations per bill cannot exceed billRemainingPaisa
 * - Total allocated cannot exceed paymentAmountPaisa
 * - Unallocated remainder becomes vendor advance
 */
export function validatePaymentAllocations(
  paymentAmountPaisa: number,
  allocations: AllocationCandidate[]
): ValidatedAllocationsResult {
  if (!Number.isInteger(paymentAmountPaisa) || paymentAmountPaisa <= 0) {
    throw new Error("Payment amount must be greater than zero");
  }

  const byBill = new Map<string, { allocatedPaisa: number; billRemainingPaisa: number }>();

  for (const item of allocations) {
    const alloc = Math.round(item.allocatedPaisa);
    if (alloc <= 0) {
      throw new Error("Allocated amount for a bill must be greater than zero");
    }
    const existing = byBill.get(item.purchaseBillId);
    if (existing) {
      existing.allocatedPaisa += alloc;
    } else {
      byBill.set(item.purchaseBillId, {
        allocatedPaisa: alloc,
        billRemainingPaisa: Math.round(item.billRemainingPaisa),
      });
    }
  }

  let totalAllocatedPaisa = 0;
  const normalizedAllocations: { purchaseBillId: string; allocatedPaisa: number }[] = [];

  for (const [purchaseBillId, data] of byBill.entries()) {
    if (data.allocatedPaisa > data.billRemainingPaisa) {
      throw new Error(
        `Allocation (${(data.allocatedPaisa / 100).toFixed(2)}) exceeds bill outstanding (${(data.billRemainingPaisa / 100).toFixed(2)})`
      );
    }
    totalAllocatedPaisa += data.allocatedPaisa;
    normalizedAllocations.push({
      purchaseBillId,
      allocatedPaisa: data.allocatedPaisa,
    });
  }

  if (totalAllocatedPaisa > paymentAmountPaisa) {
    throw new Error(
      `Total allocations (${(totalAllocatedPaisa / 100).toFixed(2)}) cannot exceed payment amount (${(paymentAmountPaisa / 100).toFixed(2)})`
    );
  }

  return {
    totalAllocatedPaisa,
    unallocatedAdvancePaisa: paymentAmountPaisa - totalAllocatedPaisa,
    normalizedAllocations,
  };
}

/**
 * Suggests FIFO (oldest bill first) allocation split across unpaid bills.
 */
export function suggestOldestFirstAllocations(
  paymentAmountPaisa: number,
  unpaidBills: Array<{ id: string; billDate: string; remainingPaisa: number }>
): { purchaseBillId: string; allocatedPaisa: number }[] {
  let remainingPayment = Math.max(0, Math.round(paymentAmountPaisa));
  const sorted = [...unpaidBills]
    .filter((b) => b.remainingPaisa > 0)
    .sort((a, b) => a.billDate.localeCompare(b.billDate));

  const suggestions: { purchaseBillId: string; allocatedPaisa: number }[] = [];
  for (const bill of sorted) {
    if (remainingPayment <= 0) break;
    const alloc = Math.min(remainingPayment, bill.remainingPaisa);
    if (alloc > 0) {
      suggestions.push({ purchaseBillId: bill.id, allocatedPaisa: alloc });
      remainingPayment -= alloc;
    }
  }
  return suggestions;
}

export type RawLedgerRow = Omit<LedgerEntry, "runningBalancePaisa" | "balanceDirection">;

/**
 * Computes running balance across ledger rows deterministically.
 * Opening balance is always ordered first on the same date.
 * Positive running balance = Payable to vendor.
 * Negative running balance = Vendor Advance / Credit.
 */
export function computeRunningLedger(
  entries: RawLedgerRow[],
  initialCarryForwardPaisa = 0
): LedgerEntry[] {
  const sorted = [...entries].sort((a, b) => {
    const dateCmp = a.entryDate.localeCompare(b.entryDate);
    if (dateCmp !== 0) return dateCmp;
    if (a.entryType === "opening_balance" && b.entryType !== "opening_balance") return -1;
    if (b.entryType === "opening_balance" && a.entryType !== "opening_balance") return 1;
    const createdCmp = a.createdAt.localeCompare(b.createdAt);
    if (createdCmp !== 0) return createdCmp;
    return a.id.localeCompare(b.id);
  });

  let running = Math.round(initialCarryForwardPaisa);
  return sorted.map((entry) => {
    running = running + entry.debitPaisa - entry.creditPaisa;
    const balanceDirection: LedgerEntry["balanceDirection"] =
      running > 0 ? "payable" : running < 0 ? "advance" : "settled";
    return {
      ...entry,
      runningBalancePaisa: running,
      balanceDirection,
    };
  });
}

export type AgingBucketKey = "0-30" | "31-60" | "61-90" | "90+";

export function calculateDaysBetween(fromDateStr: string, toDateStr: string): number {
  const [fy, fm, fd] = fromDateStr.slice(0, 10).split("-").map(Number);
  const [ty, tm, td] = toDateStr.slice(0, 10).split("-").map(Number);
  const fromUtc = Date.UTC(fy, fm - 1, fd);
  const toUtc = Date.UTC(ty, tm - 1, td);
  return Math.max(0, Math.floor((toUtc - fromUtc) / (1000 * 60 * 60 * 24)));
}

export function classifyAgingBucket(
  billDateStr: string,
  asOfDateStr: string,
  thresholds: [number, number, number] = [30, 60, 90]
): { bucket: AgingBucketKey; ageDays: number } {
  const ageDays = calculateDaysBetween(billDateStr, asOfDateStr);
  const [t1, t2, t3] = thresholds;
  if (ageDays <= t1) return { bucket: "0-30", ageDays };
  if (ageDays <= t2) return { bucket: "31-60", ageDays };
  if (ageDays <= t3) return { bucket: "61-90", ageDays };
  return { bucket: "90+", ageDays };
}

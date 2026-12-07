import { describe, expect, it } from "vitest";
import {
  calculateBillTotalPaisa,
  calculateItemLineTotalPaisa,
  classifyAgingBucket,
  computeRunningLedger,
  signedOpeningBalancePaisa,
  suggestOldestFirstAllocations,
  toPaisa,
  validatePaymentAllocations,
} from "@/lib/accounting/math";
import { formatPKRAbs, formatVendorBalance } from "@/lib/format";
import { purchaseItemInputSchema } from "@/lib/validation/schemas";

describe("Accounting Math & Sign Convention", () => {
  it("converts PKR amounts to exact integer paisa without float drift", () => {
    expect(toPaisa("125,000.50")).toBe(12500050);
    expect(toPaisa(0.1 + 0.2)).toBe(30);
    expect(() => toPaisa(-10)).toThrow();
    expect(() => toPaisa("abc")).toThrow();
  });

  it("calculates itemized line totals and bill totals accurately including large and decimal quantities", () => {
    expect(calculateItemLineTotalPaisa(125, toPaisa(250))).toBe(toPaisa(31250));
    expect(calculateItemLineTotalPaisa(1250, toPaisa(12.5))).toBe(toPaisa(15625));
    expect(calculateItemLineTotalPaisa(10.25, toPaisa(400))).toBe(toPaisa(4100));
    expect(calculateItemLineTotalPaisa(1.5, toPaisa(300))).toBe(toPaisa(450));
    expect(calculateItemLineTotalPaisa(2.75, toPaisa(1000))).toBe(toPaisa(2750));

    const total = calculateBillTotalPaisa([
      { quantity: 400, ratePaisa: toPaisa(920) },
      { quantity: 65, ratePaisa: toPaisa(1050) },
    ]);
    expect(total).toBe(toPaisa(436250));

    for (const q of [10, 25, 100, 125, 500, 1000, 1250, 1.5, 2.75, 10.25]) {
      const parsed = purchaseItemInputSchema.safeParse({
        description: "Test Cloth",
        categoryId: "cat-1",
        quantity: q,
        unit: "m",
        rate: 250,
      });
      expect(parsed.success).toBe(true);
    }
  });

  it("formats payable vs vendor advance clearly without unexplained negative payable", () => {
    expect(formatPKRAbs(12500000)).toBe("Rs. 125,000.00");
    const payable = formatVendorBalance(12500000);
    expect(payable.direction).toBe("payable");
    expect(payable.fullText).toBe("Rs. 125,000.00 Payable");

    const advance = formatVendorBalance(-2500000);
    expect(advance.direction).toBe("advance");
    expect(advance.fullText).toBe("Rs. 25,000.00 Vendor Advance / Credit");

    const settled = formatVendorBalance(0);
    expect(settled.direction).toBe("settled");
  });

  it("rejects allocations exceeding payment amount or bill outstanding", () => {
    expect(() =>
      validatePaymentAllocations(toPaisa(5000), [
        { purchaseBillId: "b1", allocatedPaisa: toPaisa(6000), billRemainingPaisa: toPaisa(10000) },
      ])
    ).toThrow(/exceed payment amount/i);

    expect(() =>
      validatePaymentAllocations(toPaisa(10000), [
        { purchaseBillId: "b1", allocatedPaisa: toPaisa(6000), billRemainingPaisa: toPaisa(4000) },
      ])
    ).toThrow(/exceeds bill outstanding/i);

    expect(() =>
      validatePaymentAllocations(toPaisa(5000), [
        { purchaseBillId: "b1", allocatedPaisa: 0, billRemainingPaisa: toPaisa(5000) },
      ])
    ).toThrow(/greater than zero/i);
  });

  it("splits payment across multiple bills and computes unallocated vendor advance", () => {
    const res = validatePaymentAllocations(toPaisa(100000), [
      { purchaseBillId: "b1", allocatedPaisa: toPaisa(35000), billRemainingPaisa: toPaisa(35000) },
      { purchaseBillId: "b2", allocatedPaisa: toPaisa(25000), billRemainingPaisa: toPaisa(40000) },
    ]);
    expect(res.totalAllocatedPaisa).toBe(toPaisa(60000));
    expect(res.unallocatedAdvancePaisa).toBe(toPaisa(40000));
  });

  it("suggests oldest-first FIFO allocations across unpaid bills", () => {
    const suggested = suggestOldestFirstAllocations(toPaisa(50000), [
      { id: "b2", billDate: "2026-10-15", remainingPaisa: toPaisa(40000) },
      { id: "b1", billDate: "2026-09-01", remainingPaisa: toPaisa(30000) },
    ]);
    expect(suggested).toEqual([
      { purchaseBillId: "b1", allocatedPaisa: toPaisa(30000) },
      { purchaseBillId: "b2", allocatedPaisa: toPaisa(20000) },
    ]);
  });

  it("computes deterministic running ledger with opening balance first", () => {
    const obPaisa = signedOpeningBalancePaisa(toPaisa(10000), "payable");
    expect(obPaisa).toBe(1000000);

    const ledger = computeRunningLedger([
      {
        id: "2",
        organizationId: "org",
        vendorId: "v1",
        entryType: "purchase_bill",
        sourceType: "purchase_bill",
        sourceId: "bill1",
        referenceCode: "PB-1",
        debitPaisa: toPaisa(25000),
        creditPaisa: 0,
        entryDate: "2026-05-01",
        description: "Bill 1",
        enteredBy: "u1",
        enteredByName: "Admin",
        isDemo: false,
        createdAt: "2026-05-01T08:00:00Z",
      },
      {
        id: "1",
        organizationId: "org",
        vendorId: "v1",
        entryType: "opening_balance",
        sourceType: "opening_balance",
        sourceId: "ob1",
        referenceCode: "OB",
        debitPaisa: toPaisa(10000),
        creditPaisa: 0,
        entryDate: "2026-05-01",
        description: "Opening",
        enteredBy: "u1",
        enteredByName: "Admin",
        isDemo: false,
        createdAt: "2026-05-01T09:00:00Z",
      },
      {
        id: "3",
        organizationId: "org",
        vendorId: "v1",
        entryType: "payment",
        sourceType: "payment",
        sourceId: "pay1",
        referenceCode: "PV-1",
        debitPaisa: 0,
        creditPaisa: toPaisa(40000),
        entryDate: "2026-05-05",
        description: "Overpayment / Advance",
        enteredBy: "u1",
        enteredByName: "Admin",
        isDemo: false,
        createdAt: "2026-05-05T10:00:00Z",
      },
    ]);

    expect(ledger[0].entryType).toBe("opening_balance");
    expect(ledger[0].runningBalancePaisa).toBe(toPaisa(10000));
    expect(ledger[1].runningBalancePaisa).toBe(toPaisa(35000));
    expect(ledger[2].runningBalancePaisa).toBe(-toPaisa(5000));
    expect(ledger[2].balanceDirection).toBe("advance");
  });

  it("classifies aging buckets accurately", () => {
    expect(classifyAgingBucket("2026-11-20", "2026-12-04").bucket).toBe("0-30");
    expect(classifyAgingBucket("2026-10-20", "2026-12-04").bucket).toBe("31-60");
    expect(classifyAgingBucket("2026-09-20", "2026-12-04").bucket).toBe("61-90");
    expect(classifyAgingBucket("2026-08-01", "2026-12-04").bucket).toBe("90+");
  });
});

import { toPaisa } from "@/lib/accounting/math";

export const APP_TIMEZONE = "Asia/Karachi";

/**
 * Formats integer paisa as PKR currency, e.g. "Rs. 125,000.00".
 * Never emits an ambiguous bare negative payable; pass formatVendorBalance for signed ledger balances.
 */
export function formatPKR(paisa: number): string {
  const safe = Number.isFinite(paisa) ? Math.round(paisa) : 0;
  const absAmount = Math.abs(safe) / 100;
  const formatted = absAmount.toLocaleString("en-PK", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return safe < 0 ? `-Rs. ${formatted}` : `Rs. ${formatted}`;
}

export function formatPKRAbs(paisa: number): string {
  const safe = Number.isFinite(paisa) ? Math.abs(Math.round(paisa)) : 0;
  const formatted = (safe / 100).toLocaleString("en-PK", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return `Rs. ${formatted}`;
}

export interface FormattedVendorBalance {
  direction: "payable" | "advance" | "settled";
  badgeLabel: string;
  shortLabel: string;
  amountFormatted: string;
  fullText: string;
}

export function formatVendorBalance(signedPaisa: number): FormattedVendorBalance {
  const safe = Number.isFinite(signedPaisa) ? Math.round(signedPaisa) : 0;
  if (safe > 0) {
    const amountFormatted = formatPKRAbs(safe);
    return {
      direction: "payable",
      badgeLabel: "Payable",
      shortLabel: amountFormatted,
      amountFormatted,
      fullText: `${amountFormatted} Payable`,
    };
  }
  if (safe < 0) {
    const amountFormatted = formatPKRAbs(Math.abs(safe));
    return {
      direction: "advance",
      badgeLabel: "Vendor Advance",
      shortLabel: `${amountFormatted} (Adv)`,
      amountFormatted,
      fullText: `${amountFormatted} Vendor Advance / Credit`,
    };
  }
  return {
    direction: "settled",
    badgeLabel: "Settled",
    shortLabel: "Rs. 0.00",
    amountFormatted: "Rs. 0.00",
    fullText: "Rs. 0.00 Settled",
  };
}

export function parsePKRToPaisa(value: string | number): number {
  return toPaisa(value);
}

/**
 * Formats an ISO date or YYYY-MM-DD in Asia/Karachi timezone for display.
 */
export function formatDatePK(dateStr: string | null | undefined): string {
  if (!dateStr) return "—";
  if (/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
    const [y, m, d] = dateStr.split("-").map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d));
    return dt.toLocaleDateString("en-GB", {
      day: "2-digit",
      month: "short",
      year: "numeric",
      timeZone: "UTC",
    });
  }
  const dt = new Date(dateStr);
  if (Number.isNaN(dt.getTime())) return dateStr;
  return dt.toLocaleDateString("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    timeZone: APP_TIMEZONE,
  });
}

export function formatDateTimePK(dateStr: string | null | undefined): string {
  if (!dateStr) return "—";
  const dt = new Date(dateStr);
  if (Number.isNaN(dt.getTime())) return dateStr;
  return dt.toLocaleString("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
    timeZone: APP_TIMEZONE,
  });
}

export function todayDatePK(): string {
  const now = new Date();
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: APP_TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const year = parts.find((p) => p.type === "year")?.value ?? "2026";
  const month = parts.find((p) => p.type === "month")?.value ?? "01";
  const day = parts.find((p) => p.type === "day")?.value ?? "01";
  return `${year}-${month}-${day}`;
}

export function daysAgoDatePK(days: number): string {
  const today = todayDatePK();
  const [y, m, d] = today.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d - days));
  return dt.toISOString().slice(0, 10);
}

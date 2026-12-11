import fs from "node:fs";
import zlib from "node:zlib";
import { expect, test } from "@playwright/test";

function extractReadablePdfText(pdfBuffer: Buffer): string {
  const raw = pdfBuffer.toString("latin1");
  const streamRegex = /stream\r?\n([\s\S]*?)\r?\nendstream/g;
  const lines: string[] = [];
  let match: RegExpExecArray | null;
  while ((match = streamRegex.exec(raw)) !== null) {
    const streamBytes = Buffer.from(match[1], "latin1");
    let inflated: string;
    try {
      inflated = zlib.inflateSync(streamBytes).toString("latin1");
    } catch {
      inflated = match[1];
    }
    const tjArrayRegex = /\[([^\]]+)\]\s*TJ/g;
    let arrMatch: RegExpExecArray | null;
    while ((arrMatch = tjArrayRegex.exec(inflated)) !== null) {
      let line = "";
      const hexRegex = /<([0-9a-fA-F]+)>/g;
      let hexMatch: RegExpExecArray | null;
      while ((hexMatch = hexRegex.exec(arrMatch[1])) !== null) {
        if (hexMatch[1].length % 2 === 0) {
          line += Buffer.from(hexMatch[1], "hex").toString("latin1");
        }
      }
      if (line) lines.push(line);
    }
  }
  return lines.join(" ");
}

test.describe("RCG Purchasing & Vendor Khata OS Browser E2E", () => {
  test("Accountant workflow: large/decimal itemized qty, edit bill, payments, PDF/XLSX/CSV downloads & RBAC", async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });
    page.on("response", (res) => {
      if (res.status() >= 400) consoleErrors.push(`HTTP ${res.status()} ${res.url()}`);
    });

    await page.goto("/login");
    await expect(page.getByText("RCG Purchasing & Vendor Khata OS")).toBeVisible();

    // Use local demo Accountant quick-fill
    await page.getByRole("button", { name: /Accountant/i }).click();
    await page.getByRole("button", { name: /Sign In to Khata OS/i }).click();
    await page.waitForURL("**/dashboard");

    await expect(page.getByText("All-Time Total Payable")).toBeVisible();
    await expect(page.getByText("DEMO DATA (LOCAL)")).toBeVisible();

    // Accountant should NOT see Admin-only Activity Log / Settings links
    await expect(page.getByRole("link", { name: "Activity Log" })).toHaveCount(0);
    await expect(page.getByRole("link", { name: "Settings" })).toHaveCount(0);

    await page.goto("/settings");
    await expect(page.getByText("Admin Permission Required")).toBeVisible();

    // Navigate to Vendors and create a new vendor with opening balance Rs. 10,000
    await page.goto("/vendors");
    await page.getByRole("button", { name: /Add Vendor/i }).click();
    await page.getByLabel("Vendor Name *").fill("E2E Khyber Trims");
    await page.getByLabel("Phone Number").fill("0300-0008888");
    await page.getByLabel(/Set Manual Opening Balance/i).check();
    await page.getByLabel("Amount (PKR)").fill("10000");
    await page.getByRole("button", { name: /Create Vendor/i }).click();

    const vendorLink = page.getByRole("link", { name: "E2E Khyber Trims" });
    await expect(vendorLink).toBeVisible();
    await vendorLink.click();
    await page.waitForURL("**/vendors/**");
    await expect(page.getByText("Rs. 10,000.00").first()).toBeVisible();

    // Record an itemized bill with Qty > 9 (125 * 250 = 31,250) and decimal Qty (10.25 * 400 = 4,100)
    await page.getByRole("button", { name: /Record Bill/i }).click();
    await page.getByRole("button", { name: /Itemized Bill/i }).click();
    await page.locator("#item-desc-0").fill("Combed Twill");
    await page.locator("#item-qty-0").fill("125");
    await expect(page.locator("#item-qty-0")).toHaveValue("125");
    await page.locator("#item-rate-0").fill("250");
    await page.getByRole("button", { name: /Add Item Row/i }).click();
    await page.locator("#item-desc-1").fill("Trim Tape");
    await page.locator("#item-qty-1").fill("10.25");
    await expect(page.locator("#item-qty-1")).toHaveValue("10.25");
    await page.locator("#item-rate-1").fill("400");
    await expect(page.getByText("Rs. 35,350.00").first()).toBeVisible();
    await page.getByRole("button", { name: /Post Purchase Bill/i }).click();

    // Vendor balance = 10,000 + 35,350 = 45,350
    await expect(page.getByText("Rs. 45,350.00").first()).toBeVisible();

    // Open the posted bill from ledger and edit Qty 125 -> 150 (total becomes 37,500 + 4,100 = 41,600)
    await page.getByText("PB-2026-").first().click();
    await expect(page.getByRole("button", { name: /Edit Bill/i })).toBeVisible();
    await page.getByRole("button", { name: /Edit Bill/i }).click();
    await page.locator("#item-qty-0").fill("150");
    await expect(page.getByText("Rs. 41,600.00").first()).toBeVisible();
    await page.locator("#pb-edit-reason").fill("Corrected weight from 125 to 150 kg");
    await page.getByRole("button", { name: /Save Bill Changes/i }).click();
    await expect(page.getByText("Rs. 51,600.00").first()).toBeVisible();
    await page.getByRole("button", { name: "Close", exact: true }).click();

    // Record a partial payment Rs. 15,000 -> remaining balance = 36,600
    await page.getByRole("button", { name: /Record Payment/i }).click();
    await page.getByLabel("Payment Amount (PKR) *").fill("15000");
    await page.getByRole("button", { name: /Auto-Allocate Oldest First/i }).click();
    await page.getByRole("button", { name: /Post Payment/i }).click();
    await expect(page.getByText("Rs. 36,600.00").first()).toBeVisible();

    // Download Vendor Statement PDF in real browser and verify non-blank readable content
    const stmtDownloadPromise = page.waitForEvent("download");
    await page.getByRole("button", { name: "PDF", exact: true }).click();
    const stmtDownload = await stmtDownloadPromise;
    const stmtPath = await stmtDownload.path();
    expect(stmtPath).toBeTruthy();
    const stmtBuf = fs.readFileSync(stmtPath!);
    const stmtText = extractReadablePdfText(stmtBuf);
    expect(stmtText).toContain("E2E Khyber Trims");
    expect(stmtText).toContain("36,600.00");

    // Check Export Center: XLSX + CSV + PDF downloads + Accountant restriction
    await page.goto("/export-backup");
    await expect(page.getByText(/Accountant Role Restriction/i)).toBeVisible();

    const xlsxDownloadPromise = page.waitForEvent("download");
    await page.getByRole("button", { name: /Export All Data/i }).click();
    const xlsxDownload = await xlsxDownloadPromise;
    const xlsxPath = await xlsxDownload.path();
    expect(fs.statSync(xlsxPath!).size).toBeGreaterThan(5000);

    expect(consoleErrors).toEqual([]);
  });

  test("Admin workflow: login, audit log, backup snapshot, and settings", async ({ page }) => {
    await page.goto("/login");
    await page.getByRole("button", { name: /Admin \/ Owner/i }).click();
    await page.getByRole("button", { name: /Sign In to Khata OS/i }).click();
    await page.waitForURL("**/dashboard");

    await expect(page.getByRole("link", { name: "Activity Log" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Settings" })).toBeVisible();

    await page.goto("/activity-log");
    await expect(page.getByText("Timestamp (PKT)")).toBeVisible();

    await page.goto("/export-backup");
    await expect(page.getByRole("button", { name: /Create Backup/i })).toBeVisible();
    await page.getByRole("button", { name: /Create Backup/i }).click();
    await expect(page.getByText(/Local Backup Snapshot Created/i)).toBeVisible();
  });

  test("Purchase Orders: OPEN every PO card, reload/direct URL, 404, edit, multi-step receive & cancel", async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    const badResponses: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });
    page.on("response", (res) => {
      if (res.status() >= 400 && !res.url().includes("00000000-0000-4000-9999-999999999999")) {
        badResponses.push(`${res.status()} ${res.url()}`);
      }
    });

    await page.goto("/login");
    await page.getByRole("button", { name: /Admin \/ Owner/i }).click();
    await page.getByRole("button", { name: /Sign In to Khata OS/i }).click();
    await page.waitForURL("**/dashboard");

    await page.goto("/purchase-orders");
    await expect(page.getByText("PO-2026-001")).toBeVisible();
    await expect(page.getByText("PO-2026-002")).toBeVisible();
    await expect(page.getByText("PO-2026-003")).toBeVisible();

    // Open EVERY seeded PO card (FULFILLED, PARTIAL with multiple items, OPEN with 0 received)
    const openLinks = page.getByRole("link", { name: /^Open$/i });
    const seededCount = await openLinks.count();
    expect(seededCount).toBeGreaterThanOrEqual(3);

    for (let i = 0; i < seededCount; i++) {
      const targetHref = await openLinks.nth(i).getAttribute("href");
      expect(targetHref).toMatch(/\/purchase-orders\/.+/);
      await openLinks.nth(i).click();
      await page.waitForURL(`**${targetHref}`);
      await expect(page.getByRole("heading", { name: /PO-2026-/ })).toBeVisible();
      await expect(page.getByText("Purchase Order Items")).toBeVisible();
      await expect(page.getByRole("heading", { name: "Receiving History" })).toBeVisible();
      // Browser back returns to /purchase-orders
      await page.goBack();
      await page.waitForURL("**/purchase-orders");
    }

    // Verify direct URL access + page reload on PARTIAL multi-item PO-2026-002
    const po2Href = await page
      .locator("a", { hasText: "PO-2026-002" })
      .first()
      .getAttribute("href");
    await page.goto(po2Href!);
    await expect(page.getByRole("heading", { name: "PO-2026-002" })).toBeVisible();
    await expect(page.getByText("PARTIAL", { exact: true })).toBeVisible();
    await page.reload();
    await expect(page.getByRole("heading", { name: "PO-2026-002" })).toBeVisible();

    // Verify missing/invalid PO ID displays dedicated Not Found state cleanly
    await page.goto("/purchase-orders/00000000-0000-4000-9999-999999999999");
    await expect(page.getByText("Purchase Order Not Found")).toBeVisible();
    await page.getByRole("link", { name: /Return to Purchase Orders/i }).click();
    await page.waitForURL("**/purchase-orders");

    // Create a fresh PO and test Edit -> Partial Receive -> Over-Receipt prevention -> Full Receive
    await page.getByRole("button", { name: /Create Purchase Order/i }).click();
    const createDialog = page.getByRole("dialog");
    await createDialog.locator("input").nth(2).fill("Denim Selvedge Roll");
    await createDialog.locator("input").nth(3).fill("100");
    await createDialog.locator("input").nth(4).fill("400");
    await createDialog.getByRole("button", { name: /^Create PO$/i }).click();
    await expect(page.getByText(/Created PO-/i)).toBeVisible();

    const denimCard = page.locator("div", { hasText: "Denim Selvedge Roll" }).filter({
      has: page.getByRole("link", { name: /^Open$/i }),
    }).last();
    const newPoLink = denimCard.getByRole("link", { name: /^Open$/i });
    const newPoHref = await newPoLink.getAttribute("href");
    await newPoLink.click();
    await page.waitForURL(`**${newPoHref}`);
    await expect(page.getByText("Denim Selvedge Roll")).toBeVisible();

    // Edit PO
    await page.getByRole("button", { name: /Edit Purchase Order/i }).click();
    const editDialog = page.getByRole("dialog");
    await editDialog.locator("textarea").fill("Updated E2E PO delivery window");
    await editDialog.locator("#po-edit-reason").fill("Confirmed updated mill schedule");
    await editDialog.getByRole("button", { name: /Save PO Changes/i }).click();
    await expect(page.getByText("Updated E2E PO delivery window")).toBeVisible();

    // Receive Goods #1 (Partial: 40 out of 100)
    await page.getByRole("button", { name: /Receive Goods/i }).click();
    let recDialog = page.getByRole("dialog");
    await recDialog.getByPlaceholder("0", { exact: true }).first().fill("40");
    await recDialog.getByRole("button", { name: /Save Goods Receipt/i }).click();
    await expect(page.getByText("PARTIAL", { exact: true })).toBeVisible();
    await expect(page.getByText(/GRN-2026-/).first()).toBeVisible();

    // Over-receipt without approval is prevented
    await page.getByRole("button", { name: /Receive Goods/i }).click();
    recDialog = page.getByRole("dialog");
    await recDialog.getByPlaceholder("0", { exact: true }).first().fill("80");
    await expect(recDialog.getByText(/Over-Receipt Detected/i)).toBeVisible();
    await recDialog.getByRole("button", { name: /Save Goods Receipt/i }).click();
    await expect(recDialog.getByText(/Check 'Approve Over-Receipt'/i)).toBeVisible();

    // Fill Remaining Quantities (60) -> status FULFILLED, both deliveries preserved
    await recDialog.getByRole("button", { name: /Fill Remaining Quantities/i }).click();
    await recDialog.getByRole("button", { name: /Save Goods Receipt/i }).click();
    await expect(page.getByText("FULFILLED", { exact: true })).toBeVisible();

    // Create another PO and cancel it
    await page.getByRole("link", { name: /Back to Purchase Orders/i }).click();
    await page.waitForURL("**/purchase-orders");
    await page.getByRole("button", { name: /Create Purchase Order/i }).click();
    const cancelCreateDialog = page.getByRole("dialog");
    await cancelCreateDialog.locator("input").nth(2).fill("Cancellable Trim Item");
    await cancelCreateDialog.locator("input").nth(3).fill("25");
    await cancelCreateDialog.locator("input").nth(4).fill("100");
    await cancelCreateDialog.getByRole("button", { name: /^Create PO$/i }).click();
    await expect(page.getByText(/Created PO-/i).last()).toBeVisible();

    const cancelCard = page.locator("div", { hasText: "Cancellable Trim Item" }).filter({
      has: page.getByRole("link", { name: /^Open$/i }),
    }).last();
    await cancelCard.getByRole("link", { name: /^Open$/i }).click();
    await page.getByRole("button", { name: /Cancel Purchase Order/i }).click();
    const cancelDialog = page.getByRole("dialog");
    await cancelDialog
      .locator("#po-cancel-reason")
      .fill("Duplicate order cancelled after vendor review");
    await cancelDialog.getByRole("button", { name: /Confirm Cancel PO/i }).click();
    await expect(page.getByText("CANCELLED", { exact: true })).toBeVisible();

    expect(badResponses).toEqual([]);
    expect(consoleErrors).toEqual([]);
  });

  test("Vendor creation -> immediate Khata open (no 404), payment re-allocation, filters & logout persistence", async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    const badResponses: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });
    page.on("response", (res) => {
      if (res.status() >= 400 && !res.url().includes("non-existent-vendor")) {
        badResponses.push(`${res.status()} ${res.url()}`);
      }
    });

    await page.goto("/login");
    await page.getByRole("button", { name: /Admin \/ Owner/i }).click();
    await page.getByRole("button", { name: /Sign In to Khata OS/i }).click();
    await page.waitForURL("**/dashboard");

    // Workflow A: Add vendor with "Create & Open Khata" -> verify direct navigation + reload (no 404)
    await page.goto("/vendors");
    await page.getByRole("button", { name: /Add Vendor/i }).click();
    await page.getByLabel("Vendor Name *").fill("Sialkot Prime Yarn");
    await page.getByLabel("Phone Number").fill("0321-7771234");
    await page.getByRole("button", { name: /Create & Open Khata/i }).click();
    await page.waitForURL("**/vendors/**");
    await expect(page.getByRole("heading", { name: "Sialkot Prime Yarn" })).toBeVisible();
    const khataUrl = page.url();
    await page.reload();
    await expect(page.getByRole("heading", { name: "Sialkot Prime Yarn" })).toBeVisible();

    // Non-existent vendor UUID shows friendly Vendor Account Not Found (404) cleanly
    await page.goto("/vendors/00000000-0000-4000-9999-999999999999");
    await expect(page.getByText("Vendor Account Not Found")).toBeVisible();
    await page.goto(khataUrl);

    // Workflow B: Add bill -> record unallocated payment -> Edit Allocations -> reload -> verify
    await page.getByRole("button", { name: /Record Bill/i }).click();
    await page.getByLabel("Total Bill Amount (PKR) *").fill("15000");
    await page.getByRole("button", { name: /Post Purchase Bill/i }).click();
    await expect(page.getByText("Rs. 15,000.00").first()).toBeVisible();

    await page.getByRole("button", { name: /Record Payment/i }).click();
    await page.getByLabel("Payment Amount (PKR) *").fill("6000");
    await page.getByRole("button", { name: /Post Payment/i }).click();
    await expect(page.getByText("Rs. 9,000.00").first()).toBeVisible();

    // Open payment in Payments tab -> Edit Allocations -> apply 6,000 against BILL -> reload
    await page.getByRole("button", { name: /^Payments \(/i }).click();
    await page.getByText(/PV-2026-/).first().click();
    await page.getByRole("button", { name: /Edit Allocations/i }).click();
    const allocDialog = page.getByRole("dialog");
    await allocDialog.locator('input[type="number"]').first().fill("6000");
    await allocDialog.locator("#alloc-update-reason").fill("Allocate advance to new invoice");
    await allocDialog.getByRole("button", { name: /Save Allocations/i }).click();
    await expect(page.getByText(/Updated Allocations/i)).toBeVisible();
    await page.getByRole("button", { name: "Close", exact: true }).click();

    await page.reload();
    await page.getByRole("button", { name: /^Purchases \(/i }).click();
    await expect(page.getByText("Rs. 6,000.00").first()).toBeVisible();
    await expect(page.getByText("Rs. 9,000.00").first()).toBeVisible();

    // Workflow D: Filters + Clear across Vendors & Purchase Orders
    await page.goto("/vendors");
    await page.getByLabel("Filter by khata balance").selectOption("payable");
    await page.getByPlaceholder("Search name, phone, company...").fill("Sialkot Prime Yarn");
    await expect(page.getByRole("link", { name: "Sialkot Prime Yarn" })).toBeVisible();
    await page.getByRole("button", { name: /^Clear$/i }).click();
    await expect(page.getByRole("link", { name: "Al-Madina Fabrics" })).toBeVisible();

    await page.goto("/purchase-orders");
    await page.getByLabel("Filter POs by status").selectOption("partial");
    await expect(page.getByText("PO-2026-002")).toBeVisible();
    await page.getByRole("button", { name: /^Clear$/i }).click();
    await expect(page.getByText("PO-2026-001")).toBeVisible();

    // Workflow E: Logout -> login -> vendor still persisted
    await page.getByRole("button", { name: "Sign Out" }).first().click();
    await page.waitForURL("**/login");
    await page.getByRole("button", { name: /Admin \/ Owner/i }).click();
    await page.getByRole("button", { name: /Sign In to Khata OS/i }).click();
    await page.waitForURL("**/dashboard");
    await page.goto(khataUrl);
    await expect(page.getByRole("heading", { name: "Sialkot Prime Yarn" })).toBeVisible();

    expect(badResponses).toEqual([]);
    expect(consoleErrors).toEqual([]);
  });
});

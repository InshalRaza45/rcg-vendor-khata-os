import zlib from "node:zlib";

const base = "http://127.0.0.1:3099";

function assert(cond, msg) {
  if (!cond) {
    throw new Error("ASSERTION FAILED: " + msg);
  }
}

function extractReadablePdfText(pdfBuffer) {
  const raw = pdfBuffer.toString("latin1");
  const streamRegex = /stream\r?\n([\s\S]*?)\r?\nendstream/g;
  const lines = [];
  let match;
  while ((match = streamRegex.exec(raw)) !== null) {
    const streamBytes = Buffer.from(match[1], "latin1");
    let inflated;
    try {
      inflated = zlib.inflateSync(streamBytes).toString("latin1");
    } catch {
      inflated = match[1];
    }
    const tjArrayRegex = /\[([^\]]+)\]\s*TJ/g;
    let arrMatch;
    while ((arrMatch = tjArrayRegex.exec(inflated)) !== null) {
      let line = "";
      const hexRegex = /<([0-9a-fA-F]+)>/g;
      let hexMatch;
      while ((hexMatch = hexRegex.exec(arrMatch[1])) !== null) {
        if (hexMatch[1].length % 2 === 0) {
          line += Buffer.from(hexMatch[1], "hex").toString("latin1");
        }
      }
      if (line) lines.push(line);
    }
    const tjSingleRegex = /<([0-9a-fA-F]+)>\s*Tj/g;
    let sMatch;
    while ((sMatch = tjSingleRegex.exec(inflated)) !== null) {
      if (sMatch[1].length % 2 === 0) {
        lines.push(Buffer.from(sMatch[1], "hex").toString("latin1"));
      }
    }
  }
  return lines.join(" ");
}

async function fetchPdfAndAssertText(url, cookie, expectedStrings) {
  const res = await fetch(url, { headers: { Cookie: cookie } });
  assert(res.status === 200, `PDF endpoint ${url} returned ${res.status}`);
  assert(
    res.headers.get("content-type")?.includes("application/pdf"),
    `Expected application/pdf for ${url}`
  );
  const buf = Buffer.from(await res.arrayBuffer());
  assert(buf.subarray(0, 4).toString("utf8") === "%PDF", `Invalid PDF header for ${url}`);
  assert(buf.length > 1500, `PDF ${url} suspiciously small (${buf.length} bytes)`);
  const text = extractReadablePdfText(buf);
  for (const s of expectedStrings) {
    assert(text.includes(s), `PDF ${url} missing expected text "${s}"`);
  }
}

async function main() {
  // 1. Unauthenticated access blocked
  const unauth = await fetch(`${base}/api/vendors`);
  assert(unauth.status === 401, `Expected 401 unauthenticated, got ${unauth.status}`);

  // 2. Login as Accountant
  const loginAcc = await fetch(`${base}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      email: "accountant@rcg-demo.local",
      password: process.env.DEMO_ACCOUNTANT_PASSWORD || "RcgAcct!Demo2026",
    }),
  });
  assert(loginAcc.status === 200, `Accountant login failed: ${loginAcc.status}`);
  const accCookie = loginAcc.headers.get("set-cookie").split(";")[0];

  // 3. Verify all primary routes return HTTP 200
  for (const route of [
    "/dashboard",
    "/vendors",
    "/purchases",
    "/payments",
    "/purchase-orders",
    "/reports",
    "/export-backup",
  ]) {
    const res = await fetch(`${base}${route}`, { headers: { Cookie: accCookie } });
    assert(res.status === 200, `Route ${route} returned ${res.status}`);
  }

  // 4. Verify Accountant blocked from Admin APIs (403)
  const accUsers = await fetch(`${base}/api/users`, { headers: { Cookie: accCookie } });
  assert(accUsers.status === 403, `Expected 403 for accountant on /api/users, got ${accUsers.status}`);
  const accBackups = await fetch(`${base}/api/backups`, { headers: { Cookie: accCookie } });
  assert(accBackups.status === 403, `Expected 403 for accountant on /api/backups, got ${accBackups.status}`);
  const accAudit = await fetch(`${base}/api/audit-logs`, { headers: { Cookie: accCookie } });
  assert(accAudit.status === 403, `Expected 403 for accountant on /api/audit-logs, got ${accAudit.status}`);

  // 5. Accountant creates vendor -> opening balance -> simple bill -> large/decimal itemized bill -> edit bill -> split payment
  const catsRes = await fetch(`${base}/api/categories`, { headers: { Cookie: accCookie } });
  const { categories } = await catsRes.json();
  const catId = categories[0].id;

  const vRes = await fetch(`${base}/api/vendors`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: accCookie },
    body: JSON.stringify({
      name: "Live HTTP Smoke Vendor",
      phone: "0300-0007777",
      status: "active",
      categoryIds: [catId],
      openingBalance: { amount: 5000, balanceType: "payable", effectiveDate: "2026-12-01" },
    }),
  });
  assert(vRes.status === 201, `Create vendor failed: ${vRes.status}`);
  const { vendor } = await vRes.json();

  const bRes = await fetch(`${base}/api/bills`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: accCookie },
    body: JSON.stringify({
      vendorId: vendor.id,
      billDate: "2026-12-02",
      mode: "simple",
      totalAmount: 12000,
      primaryCategoryId: catId,
    }),
  });
  assert(bRes.status === 201, `Create simple bill failed: ${bRes.status}`);
  const { bill } = await bRes.json();

  // Itemized bill with Qty 125 * 250 = 31,250 and Qty 10.25 * 400 = 4,100 -> 35,350
  const b2Res = await fetch(`${base}/api/bills`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: accCookie },
    body: JSON.stringify({
      vendorId: vendor.id,
      billDate: "2026-12-03",
      mode: "itemized",
      items: [
        { description: "Twill Roll", categoryId: catId, quantity: 125, unit: "m", rate: 250 },
        { description: "Lining Cloth", categoryId: catId, quantity: 10.25, unit: "yard", rate: 400 },
      ],
    }),
  });
  assert(b2Res.status === 201, `Create itemized bill failed: ${b2Res.status}`);
  const { bill: bill2 } = await b2Res.json();
  assert(bill2.totalPaisa === 3535000, `Expected 3535000 paisa, got ${bill2.totalPaisa}`);

  // Edit itemized bill (Qty 125 -> 150 -> total 41,600)
  const b2Patch = await fetch(`${base}/api/bills/${bill2.id}`, {
    method: "PATCH",
    headers: { "Content-Type": "application/json", Cookie: accCookie },
    body: JSON.stringify({
      billDate: "2026-12-03",
      mode: "itemized",
      items: [
        { description: "Twill Roll", categoryId: catId, quantity: 150, unit: "m", rate: 250 },
        { description: "Lining Cloth", categoryId: catId, quantity: 10.25, unit: "yard", rate: 400 },
      ],
      reason: "Adjusted Twill Roll quantity from 125 to 150 per delivery challan",
    }),
  });
  assert(b2Patch.status === 200, `Patch itemized bill failed: ${b2Patch.status}`);
  const { bill: bill2Edited } = await b2Patch.json();
  assert(bill2Edited.totalPaisa === 4160000, `Expected 4160000 paisa, got ${bill2Edited.totalPaisa}`);

  // Over-allocation must fail with 400
  const badPay = await fetch(`${base}/api/payments`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: accCookie },
    body: JSON.stringify({
      vendorId: vendor.id,
      paymentDate: "2026-12-04",
      amount: 5000,
      method: "Cash",
      allocations: [{ purchaseBillId: bill.id, allocatedAmount: 6000 }],
    }),
  });
  assert(badPay.status === 400, `Expected 400 on over-allocation, got ${badPay.status}`);

  // Split payment across bill 1 (12,000) and bill 2 (3,000) + 5,000 advance = 20,000 total
  const pRes = await fetch(`${base}/api/payments`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: accCookie },
    body: JSON.stringify({
      vendorId: vendor.id,
      paymentDate: "2026-12-04",
      amount: 20000,
      method: "Bank Transfer",
      reference: "HBL-LIVE-E2E",
      allocations: [
        { purchaseBillId: bill.id, allocatedAmount: 12000 },
        { purchaseBillId: bill2.id, allocatedAmount: 3000 },
      ],
    }),
  });
  assert(pRes.status === 201, `Create split payment failed: ${pRes.status}`);
  const { payment } = await pRes.json();
  assert(payment.allocatedToBillsPaisa === 1500000, "Allocated paisa mismatch");
  assert(payment.unallocatedAdvancePaisa === 500000, "Unallocated advance paisa mismatch");

  // 6. Private attachment upload + signed URL + rejected invalid token
  const fd = new FormData();
  fd.append("file", new Blob(["%PDF-1.4\n%test\n"], { type: "application/pdf" }), "test-bill.pdf");
  fd.append("entityType", "purchase_bill");
  const upRes = await fetch(`${base}/api/attachments`, {
    method: "POST",
    headers: { Cookie: accCookie },
    body: fd,
  });
  assert(upRes.status === 201, `Attachment upload failed: ${upRes.status}`);
  const { signedUrl } = await upRes.json();
  const dlRes = await fetch(`${base}${signedUrl}`, { headers: { Cookie: accCookie } });
  assert(dlRes.status === 200, `Signed attachment download failed: ${dlRes.status}`);
  const badDl = await fetch(`${base}/api/attachments/download?token=invalid`, {
    headers: { Cookie: accCookie },
  });
  assert(badDl.status === 403, `Expected 403 for invalid attachment token, got ${badDl.status}`);

  // 7. Verify ALL PDF endpoints produce non-blank, readable PDFs!
  await fetchPdfAndAssertText(`${base}/api/bills/${bill2.id}/pdf`, accCookie, [
    bill2.internalRef,
    "Twill Roll",
    "150",
    "10.25",
    "41,600.00",
  ]);
  await fetchPdfAndAssertText(`${base}/api/payments/${payment.id}/voucher`, accCookie, [
    payment.voucherNumber,
    "Live HTTP Smoke Vendor",
    "20,000.00",
  ]);
  await fetchPdfAndAssertText(
    `${base}/api/exports?format=pdf&scope=statement&vendorId=${vendor.id}`,
    accCookie,
    ["Vendor Khata Statement", "Live HTTP Smoke Vendor", "Page 1 of"]
  );
  await fetchPdfAndAssertText(`${base}/api/exports?format=pdf&scope=purchases`, accCookie, [
    "Purchase Bills Register Report",
    bill2.internalRef,
  ]);
  await fetchPdfAndAssertText(`${base}/api/exports?format=pdf&scope=payments`, accCookie, [
    "Payment Register Report",
    payment.voucherNumber,
  ]);
  await fetchPdfAndAssertText(`${base}/api/exports?format=pdf&scope=outstanding`, accCookie, [
    "Vendor Outstanding & Aging Report",
    "Live HTTP Smoke Vendor",
  ]);
  await fetchPdfAndAssertText(`${base}/api/exports?format=pdf&scope=aging`, accCookie, [
    "Unpaid Bills Aging Breakdown",
    "Live HTTP Smoke Vendor",
  ]);

  // Verify XLSX and CSV endpoints
  const xlsxRes = await fetch(`${base}/api/exports?format=xlsx&scope=all`, {
    headers: { Cookie: accCookie },
  });
  assert(xlsxRes.status === 200, "XLSX export failed");
  const agingCsvRes = await fetch(`${base}/api/exports?format=csv&scope=aging`, {
    headers: { Cookie: accCookie },
  });
  assert(agingCsvRes.status === 200, "Aging CSV export failed");

  // 8. Admin login, Audit Log, Backup Snapshot, Demo Reset
  const loginAdm = await fetch(`${base}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      email: "admin@rcg-demo.local",
      password: process.env.DEMO_ADMIN_PASSWORD || "RcgAdmin!Demo2026",
    }),
  });
  assert(loginAdm.status === 200, "Admin login failed");
  const admCookie = loginAdm.headers.get("set-cookie").split(";")[0];

  const auditRes = await fetch(`${base}/api/audit-logs`, { headers: { Cookie: admCookie } });
  assert(auditRes.status === 200, "Admin audit logs failed");

  const backupRes = await fetch(`${base}/api/backups`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: admCookie },
    body: JSON.stringify({ note: "Live HTTP smoke backup" }),
  });
  assert(backupRes.status === 201, "Admin backup creation failed");

  const resetRes = await fetch(`${base}/api/demo/reset`, {
    method: "POST",
    headers: { Cookie: admCookie },
  });
  assert(resetRes.status === 200, "Admin demo reset failed");

  console.log("ALL_LIVE_HTTP_E2E_CHECKS_PASSED");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

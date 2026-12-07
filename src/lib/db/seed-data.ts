import crypto from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { hashPassword } from "@/lib/auth/session";
import { calculateBillTotalPaisa, calculateItemLineTotalPaisa, toPaisa } from "@/lib/accounting/math";
import type { ItemUnit, OrganizationPreferences, PaymentMethod } from "@/types/domain";

export const DEMO_ORG_ID = "00000000-0000-4000-8000-000000000001";
export const DEMO_ADMIN_ID = "00000000-0000-4000-8000-000000000101";
export const DEMO_ACCOUNTANT_ID = "00000000-0000-4000-8000-000000000102";

export const LOCAL_DEMO_CREDENTIALS = {
  adminEmail: "admin@rcg-demo.local",
  adminPassword: process.env.DEMO_ADMIN_PASSWORD || "RcgAdmin!Demo2026",
  accountantEmail: "accountant@rcg-demo.local",
  accountantPassword: process.env.DEMO_ACCOUNTANT_PASSWORD || "RcgAcct!Demo2026",
};

export const DEFAULT_ORG_PREFERENCES: OrganizationPreferences = {
  debitLabel: "Debit / Purchase",
  creditLabel: "Credit / Payment",
  allowMultipleCategoriesPerVendor: true,
  requireVendorBillNumber: false,
  enablePurchaseOrders: true,
  autoAllocateOldestFirst: true,
  agingThresholds: [30, 60, 90],
  receiptHeaderNote: "RCG Factory Purchasing & Vendor Khata (DEMO)",
  openingBalanceFormat: "signed_with_type",
  simulatedCloudBackupEnabled: true,
  backupRetentionDays: 30,
};

function uuidFromIndex(prefix: string, num: number): string {
  const padded = String(num).padStart(12, "0");
  return `00000000-0000-4000-${prefix}-${padded}`;
}

export function seedDemoDatabase(db: DatabaseSync, forceReset = false): void {
  if (forceReset) {
    db.exec(`
      DELETE FROM ledger_entries;
      DELETE FROM payment_allocations;
      DELETE FROM payments;
      DELETE FROM purchase_items;
      DELETE FROM purchase_bills;
      DELETE FROM purchase_order_receipt_items;
      DELETE FROM purchase_order_receipts;
      DELETE FROM purchase_order_items;
      DELETE FROM purchase_orders;
      DELETE FROM opening_balances;
      DELETE FROM vendor_category_links;
      DELETE FROM vendors;
      DELETE FROM vendor_categories;
      DELETE FROM attachments;
      DELETE FROM audit_logs;
      DELETE FROM backup_records;
    `);
  }

  const existingOrg = db
    .prepare("SELECT id FROM organizations WHERE id = ?")
    .get(DEMO_ORG_ID) as { id: string } | undefined;

  const nowIso = "2026-12-04T08:00:00.000Z";

  if (!existingOrg) {
    db.prepare(
      `INSERT INTO organizations (id, name, currency, timezone, preferences_json, created_at, updated_at)
       VALUES (?, 'RCG', 'PKR', 'Asia/Karachi', ?, ?, ?)`
    ).run(DEMO_ORG_ID, JSON.stringify(DEFAULT_ORG_PREFERENCES), nowIso, nowIso);
  } else if (forceReset) {
    db.prepare(
      `UPDATE organizations SET preferences_json = ?, updated_at = ? WHERE id = ?`
    ).run(JSON.stringify(DEFAULT_ORG_PREFERENCES), nowIso, DEMO_ORG_ID);
  }

  // Ensure demo users exist (without wiping admin-created users unless empty)
  const userCountRow = db
    .prepare("SELECT COUNT(*) as cnt FROM profiles WHERE organization_id = ?")
    .get(DEMO_ORG_ID) as { cnt: number };

  if (userCountRow.cnt === 0 || forceReset) {
    db.prepare("DELETE FROM profiles WHERE organization_id = ?").run(DEMO_ORG_ID);

    db.prepare(
      `INSERT INTO profiles (id, organization_id, name, email, password_hash, role, active, can_export, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 'admin', 1, 1, ?, ?)`
    ).run(
      DEMO_ADMIN_ID,
      DEMO_ORG_ID,
      "Tariq Mahmood (Demo Admin)",
      LOCAL_DEMO_CREDENTIALS.adminEmail,
      hashPassword(LOCAL_DEMO_CREDENTIALS.adminPassword),
      nowIso,
      nowIso
    );

    db.prepare(
      `INSERT INTO profiles (id, organization_id, name, email, password_hash, role, active, can_export, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 'accountant', 1, 1, ?, ?)`
    ).run(
      DEMO_ACCOUNTANT_ID,
      DEMO_ORG_ID,
      "Salman Haider (Demo Accountant)",
      LOCAL_DEMO_CREDENTIALS.accountantEmail,
      hashPassword(LOCAL_DEMO_CREDENTIALS.accountantPassword),
      nowIso,
      nowIso
    );
  }

  // Check if categories/vendors already seeded
  const vendorCountRow = db
    .prepare("SELECT COUNT(*) as cnt FROM vendors WHERE organization_id = ?")
    .get(DEMO_ORG_ID) as { cnt: number };
  if (vendorCountRow.cnt > 0 && !forceReset) {
    return;
  }

  // Categories
  const categories = [
    { id: uuidFromIndex("8100", 1), name: "Fabric", slug: "fabric", sort: 1 },
    { id: uuidFromIndex("8100", 2), name: "Thread", slug: "thread", sort: 2 },
    { id: uuidFromIndex("8100", 3), name: "Buttons", slug: "buttons", sort: 3 },
    { id: uuidFromIndex("8100", 4), name: "Embroidery", slug: "embroidery", sort: 4 },
    { id: uuidFromIndex("8100", 5), name: "Badges", slug: "badges", sort: 5 },
    { id: uuidFromIndex("8100", 6), name: "Other", slug: "other", sort: 6 },
  ];

  const insertCat = db.prepare(
    `INSERT INTO vendor_categories (id, organization_id, name, slug, active, sort_order, is_demo, created_at)
     VALUES (?, ?, ?, ?, 1, ?, 1, ?)`
  );
  for (const cat of categories) {
    insertCat.run(cat.id, DEMO_ORG_ID, cat.name, cat.slug, cat.sort, nowIso);
  }
  const catBySlug = Object.fromEntries(categories.map((c) => [c.slug, c]));

  // 10 Fictional Vendors
  const vendors = [
    {
      id: uuidFromIndex("8200", 1),
      name: "Al-Madina Fabrics",
      phone: "0300-0001001",
      company: "Al-Madina Textile Traders (DEMO)",
      address: "Plot 14, Demo Cloth Market, Faisalabad",
      notes: "DEMO DATA - Primary cotton twill & fleece supplier",
      status: "active",
      cats: ["fabric"],
      opening: { amount: 185000, type: "payable" as const, date: "2026-05-01", note: "DEMO opening register balance brought forward" },
    },
    {
      id: uuidFromIndex("8200", 2),
      name: "Ahmed Thread House",
      phone: "0300-0001002",
      company: "Ahmed Spools & Thread Co. (DEMO)",
      address: "Shop 22, Demo Yarn Bazaar, Lahore",
      notes: "DEMO DATA - High-tensile poly-core stitching threads",
      status: "active",
      cats: ["thread"],
      opening: { amount: 42000, type: "payable" as const, date: "2026-05-01", note: "DEMO opening thread khata balance" },
    },
    {
      id: uuidFromIndex("8200", 3),
      name: "Royal Buttons",
      phone: "0300-0001003",
      company: "Royal Fasteners & Buttons (DEMO)",
      address: "Block C, Demo Industrial Area, Karachi",
      notes: "DEMO DATA - Metal snaps, horn buttons, eyelets",
      status: "active",
      cats: ["buttons"],
      opening: { amount: 15000, type: "advance" as const, date: "2026-05-01", note: "DEMO opening advance deposit for custom molds" },
    },
    {
      id: uuidFromIndex("8200", 4),
      name: "Star Embroidery",
      phone: "0300-0001004",
      company: "Star Computerized Embroidery (DEMO)",
      address: "Street 5, Demo Stitching Estate, Sialkot",
      notes: "DEMO DATA - Chest crest & back panel embroidery",
      status: "active",
      cats: ["embroidery"],
      opening: { amount: 65000, type: "payable" as const, date: "2026-05-01", note: "DEMO carried forward job-work balance" },
    },
    {
      id: uuidFromIndex("8200", 5),
      name: "Classic Badges",
      phone: "0300-0001005",
      company: "Classic Woven & PVC Badges (DEMO)",
      address: "Unit 9, Demo Sports Zone, Sialkot",
      notes: "DEMO DATA - Woven labels, PVC patches, size tabs",
      status: "active",
      cats: ["badges"],
      opening: null,
    },
    {
      id: uuidFromIndex("8200", 6),
      name: "Pak Denim & Twill Mills",
      phone: "0300-0001006",
      company: "Pak Denim Demo Mills",
      address: "Sector 8, Demo Mill Road, Faisalabad",
      notes: "DEMO DATA - Heavy canvas & denim rolls",
      status: "active",
      cats: ["fabric", "other"],
      opening: { amount: 120000, type: "payable" as const, date: "2026-05-01", note: "DEMO opening mill payable" },
    },
    {
      id: uuidFromIndex("8200", 7),
      name: "Crescent Spools & Yarn",
      phone: "0300-0001007",
      company: "Crescent Yarn Agency (DEMO)",
      address: "Suite 4, Demo Circular Road, Lahore",
      notes: "DEMO DATA - Overlock cones and rib yarn",
      status: "active",
      cats: ["thread", "fabric"],
      opening: null,
    },
    {
      id: uuidFromIndex("8200", 8),
      name: "Zafar Hardware & Zippers",
      phone: "0300-0001008",
      company: "Zafar Trims Supply (DEMO)",
      address: "Lane 3, Demo Shah Alam Market, Lahore",
      notes: "DEMO DATA - Brass zippers, sliders and snap buttons",
      status: "active",
      cats: ["buttons", "other"],
      opening: { amount: 28500, type: "payable" as const, date: "2026-05-01", note: "DEMO opening hardware balance" },
    },
    {
      id: uuidFromIndex("8200", 9),
      name: "Noorani Stitch & Patches",
      phone: "0300-0001009",
      company: "Noorani Art Works (DEMO)",
      address: "Plot 19, Demo Artisan Colony, Sialkot",
      notes: "DEMO DATA - Applique embroidery and shoulder badges",
      status: "active",
      cats: ["embroidery", "badges"],
      opening: null,
    },
    {
      id: uuidFromIndex("8200", 10),
      name: "Lahore Packaging & Trims",
      phone: "0300-0001010",
      company: "Lahore Poly & Carton Co. (DEMO)",
      address: "Road 11, Demo Sundar Estate, Lahore",
      notes: "DEMO DATA - Polybags, master cartons, hang tags",
      status: "inactive",
      cats: ["other"],
      opening: null,
    },
  ];

  const insertVendor = db.prepare(
    `INSERT INTO vendors (id, organization_id, name, phone, company, address, notes, status, is_demo, created_by, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`
  );
  const insertVendorCat = db.prepare(
    `INSERT INTO vendor_category_links (vendor_id, category_id) VALUES (?, ?)`
  );
  const insertOpening = db.prepare(
    `INSERT INTO opening_balances (id, organization_id, vendor_id, amount_paisa, balance_type, effective_date, note, is_demo, entered_by, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`
  );
  const insertLedger = db.prepare(
    `INSERT INTO ledger_entries (id, organization_id, vendor_id, entry_type, source_type, source_id, reference_code, debit_paisa, credit_paisa, entry_date, description, entered_by, entered_by_name, is_demo, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`
  );

  for (let i = 0; i < vendors.length; i++) {
    const v = vendors[i];
    insertVendor.run(
      v.id,
      DEMO_ORG_ID,
      v.name,
      v.phone,
      v.company,
      v.address,
      v.notes,
      v.status,
      DEMO_ADMIN_ID,
      "2026-05-01T09:00:00.000Z",
      "2026-05-01T09:00:00.000Z"
    );
    for (const slug of v.cats) {
      insertVendorCat.run(v.id, catBySlug[slug].id);
    }
    if (v.opening) {
      const obId = uuidFromIndex("8300", i + 1);
      const amountPaisa = toPaisa(v.opening.amount);
      insertOpening.run(
        obId,
        DEMO_ORG_ID,
        v.id,
        amountPaisa,
        v.opening.type,
        v.opening.date,
        v.opening.note,
        DEMO_ADMIN_ID,
        "2026-05-01T09:05:00.000Z",
        "2026-05-01T09:05:00.000Z"
      );
      insertLedger.run(
        uuidFromIndex("8900", i + 1),
        DEMO_ORG_ID,
        v.id,
        "opening_balance",
        "opening_balance",
        obId,
        "OB-2026",
        v.opening.type === "payable" ? amountPaisa : 0,
        v.opening.type === "advance" ? amountPaisa : 0,
        v.opening.date,
        `Opening Balance (${v.opening.type === "payable" ? "Payable" : "Vendor Advance"}) - ${v.opening.note}`,
        DEMO_ADMIN_ID,
        "Tariq Mahmood (Demo Admin)",
        "2026-05-01T09:05:00.000Z"
      );
    }
  }

  // Optional Purchase Orders (3 POs)
  const pos = [
    {
      id: uuidFromIndex("8400", 1),
      vendorIdx: 0,
      poNumber: "PO-2026-001",
      orderDate: "2026-10-02",
      expectedDate: "2026-10-12",
      status: "fulfilled",
      notes: "DEMO PO - Winter fleece fabric lot",
      items: [
        { id: uuidFromIndex("8410", 1), desc: "320 GSM Cotton Fleece (Navy)", cat: "fabric", qty: 500, unit: "m" as ItemUnit, rate: 480 },
      ],
    },
    {
      id: uuidFromIndex("8400", 2),
      vendorIdx: 1,
      poNumber: "PO-2026-002",
      orderDate: "2026-11-05",
      expectedDate: "2026-11-15",
      status: "partial",
      notes: "DEMO PO - Core-spun thread cones batch",
      items: [
        { id: uuidFromIndex("8410", 2), desc: "40/2 Poly Core Thread Cone (Black)", cat: "thread", qty: 400, unit: "pcs" as ItemUnit, rate: 165 },
        { id: uuidFromIndex("8410", 3), desc: "Overlock Cone 5000m (Charcoal)", cat: "thread", qty: 200, unit: "pcs" as ItemUnit, rate: 210 },
      ],
    },
    {
      id: uuidFromIndex("8400", 3),
      vendorIdx: 2,
      poNumber: "PO-2026-003",
      orderDate: "2026-11-28",
      expectedDate: "2026-12-10",
      status: "open",
      notes: "DEMO PO - Custom RCG embossed snap buttons",
      items: [
        { id: uuidFromIndex("8410", 4), desc: "Antique Brass Snap Button 15mm", cat: "buttons", qty: 10000, unit: "pcs" as ItemUnit, rate: 14 },
      ],
    },
  ];

  const insertPO = db.prepare(
    `INSERT INTO purchase_orders (id, organization_id, vendor_id, po_number, order_date, expected_date, status, notes, is_demo, entered_by, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`
  );
  const insertPOItem = db.prepare(
    `INSERT INTO purchase_order_items (id, po_id, description, category_id, ordered_qty, unit, estimated_rate_paisa)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  );
  for (const po of pos) {
    insertPO.run(
      po.id,
      DEMO_ORG_ID,
      vendors[po.vendorIdx].id,
      po.poNumber,
      po.orderDate,
      po.expectedDate,
      po.status,
      po.notes,
      DEMO_ACCOUNTANT_ID,
      `${po.orderDate}T10:00:00.000Z`,
      `${po.orderDate}T10:00:00.000Z`
    );
    for (const item of po.items) {
      insertPOItem.run(item.id, po.id, item.desc, catBySlug[item.cat].id, item.qty, item.unit, toPaisa(item.rate));
    }
  }

  // 34 Purchase Bills across May 2026 - Dec 2026 (7+ months)
  interface SeedBillDef {
    vendorIdx: number;
    vendorBillNo: string | null;
    billDate: string;
    receivedDate: string | null;
    mode: "simple" | "itemized";
    catSlug: string;
    simpleTotal?: number;
    poId?: string;
    notes: string;
    items?: { desc: string; cat: string; qty: number; unit: ItemUnit; rate: number; poItemId?: string }[];
  }

  const billDefs: SeedBillDef[] = [
    // May 2026
    {
      vendorIdx: 0,
      vendorBillNo: "AMF-1041",
      billDate: "2026-05-12",
      receivedDate: "2026-05-13",
      mode: "itemized",
      catSlug: "fabric",
      notes: "DEMO DATA - Summer cotton jersey lot",
      items: [
        { desc: "Combed Cotton Jersey 180 GSM (White)", cat: "fabric", qty: 400, unit: "kg", rate: 920 },
        { desc: "Rib Knit Collar Fabric", cat: "fabric", qty: 65, unit: "kg", rate: 1050 },
      ],
    },
    {
      vendorIdx: 1,
      vendorBillNo: "ATH-502",
      billDate: "2026-05-18",
      receivedDate: "2026-05-18",
      mode: "simple",
      catSlug: "thread",
      simpleTotal: 54000,
      notes: "DEMO DATA - Assorted white/black stitching spools",
    },
    {
      vendorIdx: 2,
      vendorBillNo: "RB-881",
      billDate: "2026-05-24",
      receivedDate: "2026-05-25",
      mode: "itemized",
      catSlug: "buttons",
      notes: "DEMO DATA - Polo shirt 4-hole buttons",
      items: [
        { desc: "Matte Chalk Button 18L", cat: "buttons", qty: 12000, unit: "pcs", rate: 3.5 },
      ],
    },
    {
      vendorIdx: 3,
      vendorBillNo: "SE-310",
      billDate: "2026-05-29",
      receivedDate: null,
      mode: "simple",
      catSlug: "embroidery",
      simpleTotal: 78500,
      notes: "DEMO DATA - Export batch #112 chest logo embroidery",
    },

    // June 2026
    {
      vendorIdx: 5,
      vendorBillNo: "PDM-2201",
      billDate: "2026-06-06",
      receivedDate: "2026-06-07",
      mode: "itemized",
      catSlug: "fabric",
      notes: "DEMO DATA - Indigo twill fabric",
      items: [
        { desc: "10oz Indigo Cotton Twill", cat: "fabric", qty: 620, unit: "yard", rate: 410 },
        { desc: "Pocket Lining Poplin", cat: "fabric", qty: 200, unit: "m", rate: 185 },
      ],
    },
    {
      vendorIdx: 4,
      vendorBillNo: "CB-109",
      billDate: "2026-06-14",
      receivedDate: "2026-06-15",
      mode: "itemized",
      catSlug: "badges",
      notes: "DEMO DATA - Woven main neck labels",
      items: [
        { desc: "RCG Damask Woven Label (50mm)", cat: "badges", qty: 5000, unit: "pcs", rate: 9 },
        { desc: "Care Instruction Satin Label", cat: "badges", qty: 5000, unit: "pcs", rate: 4.5 },
      ],
    },
    {
      vendorIdx: 6,
      vendorBillNo: "CSY-412",
      billDate: "2026-06-21",
      receivedDate: "2026-06-21",
      mode: "simple",
      catSlug: "thread",
      simpleTotal: 46500,
      notes: "DEMO DATA - Overlock yarn cones",
    },
    {
      vendorIdx: 9,
      vendorBillNo: "LPT-77",
      billDate: "2026-06-27",
      receivedDate: "2026-06-28",
      mode: "simple",
      catSlug: "other",
      simpleTotal: 39000,
      notes: "DEMO DATA - Export corrugated master cartons",
    },

    // July 2026
    {
      vendorIdx: 0,
      vendorBillNo: "AMF-1128",
      billDate: "2026-07-08",
      receivedDate: "2026-07-09",
      mode: "itemized",
      catSlug: "fabric",
      notes: "DEMO DATA - Pique polo fabric batch",
      items: [
        { desc: "220 GSM Cotton Pique (Charcoal)", cat: "fabric", qty: 350, unit: "kg", rate: 980 },
      ],
    },
    {
      vendorIdx: 7,
      vendorBillNo: "ZHZ-301",
      billDate: "2026-07-15",
      receivedDate: "2026-07-16",
      mode: "itemized",
      catSlug: "buttons",
      notes: "DEMO DATA - Jacket zippers and metal buttons",
      items: [
        { desc: "YKK-Style Brass Zipper 24 inch", cat: "other", qty: 800, unit: "pcs", rate: 95 },
        { desc: "Gunmetal Shank Button 20mm", cat: "buttons", qty: 2000, unit: "pcs", rate: 12 },
      ],
    },
    {
      vendorIdx: 8,
      vendorBillNo: "NSP-118",
      billDate: "2026-07-23",
      receivedDate: null,
      mode: "simple",
      catSlug: "embroidery",
      simpleTotal: 64000,
      notes: "DEMO DATA - Sleeve crest applique work",
    },
    {
      vendorIdx: 1,
      vendorBillNo: "ATH-589",
      billDate: "2026-07-29",
      receivedDate: "2026-07-29",
      mode: "simple",
      catSlug: "thread",
      simpleTotal: 38200,
      notes: "DEMO DATA - Navy & khaki sewing thread",
    },

    // August 2026 (90+ days old from Dec 4 -> Overdue bucket 90+)
    {
      vendorIdx: 5,
      vendorBillNo: "PDM-2310",
      billDate: "2026-08-05",
      receivedDate: "2026-08-06",
      mode: "simple",
      catSlug: "fabric",
      simpleTotal: 215000,
      notes: "DEMO DATA - Heavy canvas roll order (partially paid, overdue 90+)",
    },
    {
      vendorIdx: 3,
      vendorBillNo: "SE-402",
      billDate: "2026-08-14",
      receivedDate: "2026-08-15",
      mode: "itemized",
      catSlug: "embroidery",
      notes: "DEMO DATA - Multi-color back embroidery",
      items: [
        { desc: "12-Color Back Emblem Embroidery", cat: "embroidery", qty: 1200, unit: "pcs", rate: 85 },
      ],
    },
    {
      vendorIdx: 2,
      vendorBillNo: "RB-940",
      billDate: "2026-08-22",
      receivedDate: "2026-08-23",
      mode: "simple",
      catSlug: "buttons",
      simpleTotal: 52000,
      notes: "DEMO DATA - Pearl shirt buttons",
    },
    {
      vendorIdx: 4,
      vendorBillNo: "CB-164",
      billDate: "2026-08-28",
      receivedDate: "2026-08-29",
      mode: "simple",
      catSlug: "badges",
      simpleTotal: 47500,
      notes: "DEMO DATA - Rubber PVC sleeve patches",
    },

    // September 2026 (61-90 days old from Dec 4)
    {
      vendorIdx: 0,
      vendorBillNo: "AMF-1240",
      billDate: "2026-09-10",
      receivedDate: "2026-09-11",
      mode: "itemized",
      catSlug: "fabric",
      notes: "DEMO DATA - Terry fleece pre-winter delivery",
      items: [
        { desc: "French Terry 280 GSM (Heather Grey)", cat: "fabric", qty: 290, unit: "kg", rate: 1020 },
        { desc: "Matching Lycra Rib", cat: "fabric", qty: 45, unit: "kg", rate: 1150 },
      ],
    },
    {
      vendorIdx: 6,
      vendorBillNo: "CSY-510",
      billDate: "2026-09-18",
      receivedDate: "2026-09-19",
      mode: "simple",
      catSlug: "thread",
      simpleTotal: 61000,
      notes: "DEMO DATA - Bulk spandex & overlock thread",
    },
    {
      vendorIdx: 7,
      vendorBillNo: "ZHZ-388",
      billDate: "2026-09-25",
      receivedDate: "2026-09-26",
      mode: "simple",
      catSlug: "other",
      simpleTotal: 73500,
      notes: "DEMO DATA - Metal D-rings, cord locks and zippers",
    },
    {
      vendorIdx: 8,
      vendorBillNo: "NSP-175",
      billDate: "2026-09-29",
      receivedDate: "2026-09-30",
      mode: "itemized",
      catSlug: "badges",
      notes: "DEMO DATA - Embroidered merrowed-edge patches",
      items: [
        { desc: "Merrowed Shoulder Patch 3 inch", cat: "badges", qty: 1800, unit: "pcs", rate: 42 },
      ],
    },

    // October 2026 (31-60 days old from Dec 4)
    {
      vendorIdx: 0,
      vendorBillNo: "AMF-1315",
      billDate: "2026-10-10",
      receivedDate: "2026-10-11",
      mode: "itemized",
      catSlug: "fabric",
      poId: pos[0].id,
      notes: "DEMO DATA - Delivered against PO-2026-001",
      items: [
        { desc: "320 GSM Cotton Fleece (Navy)", cat: "fabric", qty: 500, unit: "m", rate: 480, poItemId: pos[0].items[0].id },
      ],
    },
    {
      vendorIdx: 1,
      vendorBillNo: "ATH-670",
      billDate: "2026-10-16",
      receivedDate: "2026-10-16",
      mode: "simple",
      catSlug: "thread",
      simpleTotal: 58000,
      notes: "DEMO DATA - October garment line thread supply",
    },
    {
      vendorIdx: 3,
      vendorBillNo: "SE-489",
      billDate: "2026-10-22",
      receivedDate: "2026-10-23",
      mode: "simple",
      catSlug: "embroidery",
      simpleTotal: 112000,
      notes: "DEMO DATA - Hoodie front chest embroidery batch",
    },
    {
      vendorIdx: 5,
      vendorBillNo: "PDM-2418",
      billDate: "2026-10-28",
      receivedDate: "2026-10-29",
      mode: "itemized",
      catSlug: "fabric",
      notes: "DEMO DATA - Brushed cotton flannel",
      items: [
        { desc: "Check Flannel 190 GSM", cat: "fabric", qty: 450, unit: "yard", rate: 390 },
      ],
    },
    {
      vendorIdx: 4,
      vendorBillNo: "CB-220",
      billDate: "2026-10-30",
      receivedDate: "2026-10-31",
      mode: "simple",
      catSlug: "badges",
      simpleTotal: 34000,
      notes: "DEMO DATA - Woven size tabs",
    },

    // November 2026 (0-30 days old from Dec 4)
    {
      vendorIdx: 1,
      vendorBillNo: "ATH-712",
      billDate: "2026-11-12",
      receivedDate: "2026-11-12",
      mode: "itemized",
      catSlug: "thread",
      poId: pos[1].id,
      notes: "DEMO DATA - Partial delivery against PO-2026-002",
      items: [
        { desc: "40/2 Poly Core Thread Cone (Black)", cat: "thread", qty: 250, unit: "pcs", rate: 165, poItemId: pos[1].items[0].id },
        { desc: "Overlock Cone 5000m (Charcoal)", cat: "thread", qty: 120, unit: "pcs", rate: 210, poItemId: pos[1].items[1].id },
      ],
    },
    {
      vendorIdx: 0,
      vendorBillNo: "AMF-1402",
      billDate: "2026-11-15",
      receivedDate: "2026-11-16",
      mode: "itemized",
      catSlug: "fabric",
      notes: "DEMO DATA - Winter Interlock fabric",
      items: [
        { desc: "Double Knit Interlock (Olive)", cat: "fabric", qty: 210, unit: "kg", rate: 1080 },
        { desc: "Interlock Contrast Trim", cat: "fabric", qty: 30, unit: "kg", rate: 1120 },
      ],
    },
    {
      vendorIdx: 2,
      vendorBillNo: "RB-1012",
      billDate: "2026-11-19",
      receivedDate: "2026-11-20",
      mode: "simple",
      catSlug: "buttons",
      simpleTotal: 29500,
      notes: "DEMO DATA - Resin coat buttons",
    },
    {
      vendorIdx: 7,
      vendorBillNo: "ZHZ-455",
      billDate: "2026-11-23",
      receivedDate: "2026-11-24",
      mode: "simple",
      catSlug: "other",
      simpleTotal: 67000,
      notes: "DEMO DATA - Two-way jacket zippers",
    },
    {
      vendorIdx: 8,
      vendorBillNo: "NSP-231",
      billDate: "2026-11-26",
      receivedDate: "2026-11-27",
      mode: "simple",
      catSlug: "embroidery",
      simpleTotal: 89000,
      notes: "DEMO DATA - Jacket back crest stitching",
    },
    {
      vendorIdx: 6,
      vendorBillNo: "CSY-602",
      billDate: "2026-11-29",
      receivedDate: "2026-11-30",
      mode: "simple",
      catSlug: "thread",
      simpleTotal: 44000,
      notes: "DEMO DATA - Embroidery bobbin & top thread",
    },

    // December 2026 (current month)
    {
      vendorIdx: 0,
      vendorBillNo: "AMF-1455",
      billDate: "2026-12-01",
      receivedDate: "2026-12-01",
      mode: "simple",
      catSlug: "fabric",
      simpleTotal: 155000,
      notes: "DEMO DATA - Urgent fleece replenishment",
    },
    {
      vendorIdx: 3,
      vendorBillNo: "SE-541",
      billDate: "2026-12-02",
      receivedDate: "2026-12-02",
      mode: "simple",
      catSlug: "embroidery",
      simpleTotal: 54000,
      notes: "DEMO DATA - Batch #198 embroidery",
    },
    {
      vendorIdx: 5,
      vendorBillNo: null,
      billDate: "2026-12-03",
      receivedDate: "2026-12-03",
      mode: "itemized",
      catSlug: "fabric",
      notes: "DEMO DATA - Delivered without supplier bill number yet (delivery challan)",
      items: [
        { desc: "12oz Duck Canvas (Khaki)", cat: "fabric", qty: 300, unit: "yard", rate: 460 },
      ],
    },
  ];

  const insertBill = db.prepare(
    `INSERT INTO purchase_bills (id, organization_id, vendor_id, vendor_bill_number, internal_ref, bill_date, received_date, total_paisa, mode, primary_category_id, po_id, status, notes, attachment_id, is_demo, entered_by, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'posted', ?, NULL, 1, ?, ?)`
  );
  const insertBillItem = db.prepare(
    `INSERT INTO purchase_items (id, bill_id, description, category_id, quantity, unit, rate_paisa, line_total_paisa, po_item_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );

  const insertedBills: { id: string; vendorIdx: number; internalRef: string; totalPaisa: number; billDate: string }[] = [];

  for (let i = 0; i < billDefs.length; i++) {
    const def = billDefs[i];
    const billId = uuidFromIndex("8500", i + 1);
    const internalRef = `PB-2026-${String(i + 1).padStart(4, "0")}`;
    const vendor = vendors[def.vendorIdx];

    let totalPaisa = 0;
    if (def.mode === "simple") {
      totalPaisa = toPaisa(def.simpleTotal || 0);
    } else if (def.items) {
      totalPaisa = calculateBillTotalPaisa(
        def.items.map((it) => ({ quantity: it.qty, ratePaisa: toPaisa(it.rate) }))
      );
    }

    const createdAt = `${def.billDate}T11:${String((i % 50) + 10).padStart(2, "0")}:00.000Z`;
    insertBill.run(
      billId,
      DEMO_ORG_ID,
      vendor.id,
      def.vendorBillNo,
      internalRef,
      def.billDate,
      def.receivedDate,
      totalPaisa,
      def.mode,
      catBySlug[def.catSlug].id,
      def.poId ?? null,
      def.notes,
      i % 3 === 0 ? DEMO_ADMIN_ID : DEMO_ACCOUNTANT_ID,
      createdAt
    );

    if (def.mode === "itemized" && def.items) {
      for (let j = 0; j < def.items.length; j++) {
        const it = def.items[j];
        const ratePaisa = toPaisa(it.rate);
        const lineTotalPaisa = calculateItemLineTotalPaisa(it.qty, ratePaisa);
        insertBillItem.run(
          uuidFromIndex("8550", i * 10 + j + 1),
          billId,
          it.desc,
          catBySlug[it.cat].id,
          it.qty,
          it.unit,
          ratePaisa,
          lineTotalPaisa,
          it.poItemId ?? null
        );
      }
    }

    const enteredBy = i % 3 === 0 ? DEMO_ADMIN_ID : DEMO_ACCOUNTANT_ID;
    const enteredByName =
      i % 3 === 0 ? "Tariq Mahmood (Demo Admin)" : "Salman Haider (Demo Accountant)";

    insertLedger.run(
      uuidFromIndex("8910", i + 1),
      DEMO_ORG_ID,
      vendor.id,
      "purchase_bill",
      "purchase_bill",
      billId,
      internalRef,
      totalPaisa,
      0,
      def.billDate,
      `Purchase Bill ${internalRef}${def.vendorBillNo ? ` (Vendor #${def.vendorBillNo})` : ""} - ${def.notes}`,
      enteredBy,
      enteredByName,
      createdAt
    );

    insertedBills.push({ id: billId, vendorIdx: def.vendorIdx, internalRef, totalPaisa, billDate: def.billDate });
  }

  // Helper to get bill by index (0-based)
  // Let's create 22 realistic Payments (full, partial, split across bills, and 2 advances)
  interface SeedPaymentDef {
    vendorIdx: number;
    date: string;
    amount: number;
    method: PaymentMethod;
    reference: string | null;
    notes: string;
    allocations: { billIdx: number; amount: number }[];
  }

  const billTotal = (idx: number) => insertedBills[idx].totalPaisa / 100;

  const paymentDefs: SeedPaymentDef[] = [
    // May payments
    {
      vendorIdx: 0,
      date: "2026-05-20",
      amount: 185000,
      method: "Bank Transfer",
      reference: "HBL-TXN-88210",
      notes: "DEMO DATA - Settling opening balance for Al-Madina Fabrics",
      allocations: [],
    },
    {
      vendorIdx: 1,
      date: "2026-05-25",
      amount: billTotal(1), // 54,000 full on ATH-502
      method: "Cash",
      reference: "CASH-RCG-014",
      notes: "DEMO DATA - Full cash payment for ATH-502",
      allocations: [{ billIdx: 1, amount: billTotal(1) }],
    },
    {
      vendorIdx: 3,
      date: "2026-06-03",
      amount: billTotal(3), // 78,500 full on SE-310
      method: "Cheque",
      reference: "CHQ-MCB-44102",
      notes: "DEMO DATA - Cheque for Star Embroidery May batch",
      allocations: [{ billIdx: 3, amount: billTotal(3) }],
    },
    // June payments
    {
      vendorIdx: 0,
      date: "2026-06-10",
      amount: billTotal(0), // full on AMF-1041 (436,250)
      method: "Bank Transfer",
      reference: "HBL-TXN-89014",
      notes: "DEMO DATA - Full payment for AMF-1041",
      allocations: [{ billIdx: 0, amount: billTotal(0) }],
    },
    {
      vendorIdx: 4,
      date: "2026-06-22",
      amount: billTotal(5), // full on CB-109 (67,500)
      method: "Online/Other",
      reference: "RAST-993012",
      notes: "DEMO DATA - RAAST transfer for woven labels",
      allocations: [{ billIdx: 5, amount: billTotal(5) }],
    },
    {
      vendorIdx: 6,
      date: "2026-06-29",
      amount: billTotal(6), // full on CSY-412 (46,500)
      method: "Cash",
      reference: "CASH-RCG-028",
      notes: "DEMO DATA - Paid at yarn counter",
      allocations: [{ billIdx: 6, amount: billTotal(6) }],
    },
    {
      vendorIdx: 9,
      date: "2026-07-04",
      amount: billTotal(7), // full on LPT-77 (39,000)
      method: "Cheque",
      reference: "CHQ-MCB-44199",
      notes: "DEMO DATA - Full payment for master cartons",
      allocations: [{ billIdx: 7, amount: billTotal(7) }],
    },
    // July payments
    {
      vendorIdx: 5,
      date: "2026-07-12",
      amount: billTotal(4), // full on PDM-2201 (291,200)
      method: "Bank Transfer",
      reference: "HBL-TXN-90112",
      notes: "DEMO DATA - Denim lot settlement",
      allocations: [{ billIdx: 4, amount: billTotal(4) }],
    },
    {
      vendorIdx: 7,
      date: "2026-07-24",
      amount: billTotal(9), // full on ZHZ-301 (100,000)
      method: "Bank Transfer",
      reference: "HBL-TXN-90455",
      notes: "DEMO DATA - Zippers & buttons full settlement",
      allocations: [{ billIdx: 9, amount: billTotal(9) }],
    },
    {
      vendorIdx: 8,
      date: "2026-07-30",
      amount: billTotal(10), // full on NSP-118 (64,000)
      method: "Cash",
      reference: "CASH-RCG-041",
      notes: "DEMO DATA - Paid embroidery workshop",
      allocations: [{ billIdx: 10, amount: billTotal(10) }],
    },
    // August payments
    {
      vendorIdx: 0,
      date: "2026-08-11",
      amount: 250000, // Partial on AMF-1128 (343,000) -> 93,000 remaining
      method: "Bank Transfer",
      reference: "HBL-TXN-91200",
      notes: "DEMO DATA - Partial payment against AMF-1128",
      allocations: [{ billIdx: 8, amount: 250000 }],
    },
    {
      vendorIdx: 1,
      date: "2026-08-18",
      amount: billTotal(11), // full on ATH-589 (38,200)
      method: "Cash",
      reference: "CASH-RCG-055",
      notes: "DEMO DATA - Settled July thread bill",
      allocations: [{ billIdx: 11, amount: billTotal(11) }],
    },
    {
      vendorIdx: 3,
      date: "2026-08-29",
      amount: billTotal(13), // full on SE-402 (102,000)
      method: "Cheque",
      reference: "CHQ-MCB-44318",
      notes: "DEMO DATA - Settled August embroidery",
      allocations: [{ billIdx: 13, amount: billTotal(13) }],
    },
    // September payments
    {
      vendorIdx: 5,
      date: "2026-09-14",
      amount: 100000, // Partial on PDM-2310 (215,000) -> 115,000 remaining (90+ days overdue!)
      method: "Bank Transfer",
      reference: "HBL-TXN-92401",
      notes: "DEMO DATA - Partial payment on August canvas bill",
      allocations: [{ billIdx: 12, amount: 100000 }],
    },
    {
      vendorIdx: 2,
      date: "2026-09-20",
      amount: 94000, // Split across RB-881 (42,000) + RB-940 (52,000) = 94,000
      method: "Online/Other",
      reference: "RAST-998120",
      notes: "DEMO DATA - Split payment covering May & August Royal Buttons bills",
      allocations: [
        { billIdx: 2, amount: billTotal(2) },
        { billIdx: 14, amount: billTotal(14) },
      ],
    },
    {
      vendorIdx: 4,
      date: "2026-09-26",
      amount: 100000, // Split: CB-164 (47,500) + 52,500 unallocated advance for Classic Badges!
      method: "Bank Transfer",
      reference: "HBL-TXN-93011",
      notes: "DEMO DATA - Paid CB-164 in full + Rs. 52,500 advance for upcoming woven badge run",
      allocations: [{ billIdx: 15, amount: billTotal(15) }],
    },
    // October payments
    {
      vendorIdx: 0,
      date: "2026-10-18",
      amount: 347550, // Split: remaining 93,000 on AMF-1128 + 254,550 partial on AMF-1240 (347,550 total)
      method: "Bank Transfer",
      reference: "HBL-TXN-94102",
      notes: "DEMO DATA - Cleared AMF-1128 balance + partial on AMF-1240",
      allocations: [
        { billIdx: 8, amount: 93000 },
        { billIdx: 16, amount: 254550 },
      ],
    },
    {
      vendorIdx: 6,
      date: "2026-10-25",
      amount: billTotal(17), // full on CSY-510 (61,000)
      method: "Cash",
      reference: "CASH-RCG-079",
      notes: "DEMO DATA - Full payment for September yarn",
      allocations: [{ billIdx: 17, amount: billTotal(17) }],
    },
    {
      vendorIdx: 7,
      date: "2026-10-30",
      amount: 40000, // Partial on ZHZ-388 (73,500) -> 33,500 remaining
      method: "Cheque",
      reference: "CHQ-MCB-44501",
      notes: "DEMO DATA - Partial cheque payment on ZHZ-388",
      allocations: [{ billIdx: 18, amount: 40000 }],
    },
    // November payments
    {
      vendorIdx: 8,
      date: "2026-11-08",
      amount: billTotal(19), // full on NSP-175 (75,600)
      method: "Online/Other",
      reference: "RAST-100291",
      notes: "DEMO DATA - Full payment for shoulder patches",
      allocations: [{ billIdx: 19, amount: billTotal(19) }],
    },
    {
      vendorIdx: 0,
      date: "2026-11-22",
      amount: 333000, // Split: remaining 93,000 on AMF-1240 + full 240,000 on AMF-1315
      method: "Bank Transfer",
      reference: "HBL-TXN-95800",
      notes: "DEMO DATA - Split settlement for AMF-1240 & AMF-1315 (PO-2026-001)",
      allocations: [
        { billIdx: 16, amount: 93000 },
        { billIdx: 20, amount: 240000 },
      ],
    },
    {
      vendorIdx: 1,
      date: "2026-11-28",
      amount: 58000, // Full on ATH-670
      method: "Cash",
      reference: "CASH-RCG-092",
      notes: "DEMO DATA - Paid October thread bill",
      allocations: [{ billIdx: 21, amount: 58000 }],
    },
  ];

  const insertPayment = db.prepare(
    `INSERT INTO payments (id, organization_id, vendor_id, voucher_number, payment_date, amount_paisa, method, reference, notes, attachment_id, status, is_demo, entered_by, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, 'posted', 1, ?, ?)`
  );
  const insertAlloc = db.prepare(
    `INSERT INTO payment_allocations (id, organization_id, payment_id, purchase_bill_id, allocated_paisa, status, created_at)
     VALUES (?, ?, ?, ?, ?, 'active', ?)`
  );

  let allocCounter = 1;
  for (let i = 0; i < paymentDefs.length; i++) {
    const p = paymentDefs[i];
    const payId = uuidFromIndex("8600", i + 1);
    const voucher = `PV-2026-${String(i + 1).padStart(4, "0")}`;
    const vendor = vendors[p.vendorIdx];
    const amountPaisa = toPaisa(p.amount);
    const createdAt = `${p.date}T15:${String((i % 45) + 10).padStart(2, "0")}:00.000Z`;
    const enteredBy = i % 2 === 0 ? DEMO_ACCOUNTANT_ID : DEMO_ADMIN_ID;
    const enteredByName =
      i % 2 === 0 ? "Salman Haider (Demo Accountant)" : "Tariq Mahmood (Demo Admin)";

    insertPayment.run(
      payId,
      DEMO_ORG_ID,
      vendor.id,
      voucher,
      p.date,
      amountPaisa,
      p.method,
      p.reference,
      p.notes,
      enteredBy,
      createdAt
    );

    let allocatedSum = 0;
    for (const a of p.allocations) {
      const allocPaisa = toPaisa(a.amount);
      allocatedSum += allocPaisa;
      insertAlloc.run(
        uuidFromIndex("8650", allocCounter++),
        DEMO_ORG_ID,
        payId,
        insertedBills[a.billIdx].id,
        allocPaisa,
        createdAt
      );
    }

    if (amountPaisa > allocatedSum) {
      // Unallocated vendor advance / on-account credit
      insertAlloc.run(
        uuidFromIndex("8650", allocCounter++),
        DEMO_ORG_ID,
        payId,
        null,
        amountPaisa - allocatedSum,
        createdAt
      );
    }

    insertLedger.run(
      uuidFromIndex("8920", i + 1),
      DEMO_ORG_ID,
      vendor.id,
      "payment",
      "payment",
      payId,
      voucher,
      0,
      amountPaisa,
      p.date,
      `Payment ${voucher} (${p.method}${p.reference ? ` - ${p.reference}` : ""}) - ${p.notes}`,
      enteredBy,
      enteredByName,
      createdAt
    );
  }

  // Seed initial audit logs + simulated cloud backup status
  db.prepare(
    `INSERT INTO audit_logs (id, organization_id, actor_id, actor_name, actor_role, action, entity_type, entity_id, before_json, after_json, reason, timestamp)
     VALUES (?, ?, ?, 'Tariq Mahmood (Demo Admin)', 'admin', 'demo_seed', 'organization', ?, NULL, ?, 'Initial local demo data seeded', ?)`
  ).run(
    crypto.randomUUID(),
    DEMO_ORG_ID,
    DEMO_ADMIN_ID,
    DEMO_ORG_ID,
    JSON.stringify({ vendors: vendors.length, bills: billDefs.length, payments: paymentDefs.length }),
    "2026-12-04T08:05:00.000Z"
  );

  db.prepare(
    `INSERT INTO backup_records (id, organization_id, backup_type, status, file_path, size_bytes, record_counts_json, created_by, created_by_name, note, is_simulated, created_at)
     VALUES (?, ?, 'simulated_cloud_daily', 'success', NULL, 0, ?, ?, 'System Scheduler (SIMULATED)', 'SIMULATED daily cloud backup check (local demo mode - not a real cloud backup)', 1, ?)`
  ).run(
    crypto.randomUUID(),
    DEMO_ORG_ID,
    JSON.stringify({ vendors: vendors.length, bills: billDefs.length, payments: paymentDefs.length }),
    DEMO_ADMIN_ID,
    "2026-12-04T03:00:00.000Z"
  );
}

import { DatabaseSync } from "node:sqlite";
import { Pool, type PoolClient, types } from "pg";
import { hashPassword } from "@/lib/auth/session";
import { initializeLocalSqliteSchema } from "@/lib/db/local-schema";
import {
  DEFAULT_ORG_PREFERENCES,
  DEMO_ACCOUNTANT_ID,
  DEMO_ADMIN_ID,
  DEMO_ORG_ID,
  LOCAL_DEMO_CREDENTIALS,
  seedDemoDatabase,
} from "@/lib/db/seed-data";

// Return PostgreSQL DATE (OID 1082) as raw YYYY-MM-DD string and INT8/BIGINT (OID 20) as JS number
types.setTypeParser(1082, (val) => val);
types.setTypeParser(20, (val) => (val === null ? 0 : Number(val)));

let globalPool: Pool | null = null;
let schemaReadyPromise: Promise<void> | null = null;

export function getPostgresConnectionString(): string | null {
  const candidates = [
    process.env.POSTGRES_URL,
    process.env.DATABASE_URL,
    process.env.POSTGRES_URL_NON_POOLING,
  ];
  for (const raw of candidates) {
    const trimmed = raw?.trim();
    if (trimmed && !trimmed.includes("[SENSITIVE]") && !trimmed.includes("your-project")) {
      return trimmed;
    }
  }
  return null;
}

export function getPostgresPool(): Pool {
  if (globalPool) return globalPool;
  const connStr = getPostgresConnectionString();
  if (!connStr) {
    throw new Error("POSTGRES_URL is not configured.");
  }
  const needsSsl =
    connStr.includes("sslmode=") ||
    connStr.includes("supabase.") ||
    connStr.includes("pooler.supabase.com") ||
    process.env.VERCEL === "1";

  // Remove query `sslmode` so pg-connection-string does not override `ssl.rejectUnauthorized: false`
  // on Vercel <-> Supabase pooler chains (which otherwise fail with SELF_SIGNED_CERT_IN_CHAIN).
  let normalizedConnStr = connStr;
  if (needsSsl) {
    try {
      const parsed = new URL(connStr);
      parsed.searchParams.delete("sslmode");
      normalizedConnStr = parsed.toString();
    } catch {
      normalizedConnStr = connStr
        .replace(/([?&])sslmode=[^&]*&?/gi, "$1")
        .replace(/[?&]$/, "");
    }
  }

  globalPool = new Pool({
    connectionString: normalizedConnStr,
    max: 6,
    idleTimeoutMillis: 20000,
    connectionTimeoutMillis: 10000,
    ssl: needsSsl ? { rejectUnauthorized: false } : undefined,
  });
  return globalPool;
}

export async function __resetPostgresPoolForTests(): Promise<void> {
  schemaReadyPromise = null;
  if (globalPool) {
    await globalPool.end().catch(() => {});
    globalPool = null;
  }
}

export async function ensurePostgresReady(): Promise<Pool> {
  const pool = getPostgresPool();
  if (!schemaReadyPromise) {
    schemaReadyPromise = initializeAndSeedPostgres(pool).catch((err) => {
      schemaReadyPromise = null;
      throw err;
    });
  }
  await schemaReadyPromise;
  return pool;
}

async function initializeAndSeedPostgres(pool: Pool): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query(`
      CREATE EXTENSION IF NOT EXISTS "pgcrypto";

      CREATE TABLE IF NOT EXISTS organizations (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        name TEXT NOT NULL DEFAULT 'RCG',
        currency TEXT NOT NULL DEFAULT 'PKR',
        timezone TEXT NOT NULL DEFAULT 'Asia/Karachi',
        preferences JSONB NOT NULL DEFAULT '{}'::jsonb,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS profiles (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        auth_user_id UUID UNIQUE,
        organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        email TEXT NOT NULL UNIQUE,
        password_hash TEXT,
        role TEXT NOT NULL CHECK (role IN ('admin', 'accountant')),
        active BOOLEAN NOT NULL DEFAULT TRUE,
        can_export BOOLEAN NOT NULL DEFAULT TRUE,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      ALTER TABLE profiles ADD COLUMN IF NOT EXISTS password_hash TEXT;

      CREATE TABLE IF NOT EXISTS vendor_categories (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        slug TEXT NOT NULL,
        active BOOLEAN NOT NULL DEFAULT TRUE,
        sort_order INTEGER NOT NULL DEFAULT 0,
        is_demo BOOLEAN NOT NULL DEFAULT FALSE,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        UNIQUE (organization_id, slug)
      );

      CREATE TABLE IF NOT EXISTS vendors (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        phone TEXT,
        company TEXT,
        address TEXT,
        notes TEXT,
        status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
        is_demo BOOLEAN NOT NULL DEFAULT FALSE,
        created_by UUID REFERENCES profiles(id),
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE INDEX IF NOT EXISTS idx_vendors_org_status ON vendors(organization_id, status);
      CREATE INDEX IF NOT EXISTS idx_vendors_org_name ON vendors(organization_id, name);

      CREATE TABLE IF NOT EXISTS vendor_category_links (
        vendor_id UUID NOT NULL REFERENCES vendors(id) ON DELETE CASCADE,
        category_id UUID NOT NULL REFERENCES vendor_categories(id) ON DELETE CASCADE,
        PRIMARY KEY (vendor_id, category_id)
      );

      CREATE TABLE IF NOT EXISTS opening_balances (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
        vendor_id UUID NOT NULL UNIQUE REFERENCES vendors(id) ON DELETE CASCADE,
        amount_paisa BIGINT NOT NULL CHECK (amount_paisa >= 0),
        balance_type TEXT NOT NULL CHECK (balance_type IN ('payable', 'advance')),
        effective_date DATE NOT NULL,
        note TEXT,
        is_demo BOOLEAN NOT NULL DEFAULT FALSE,
        entered_by UUID REFERENCES profiles(id),
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS purchase_orders (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
        vendor_id UUID NOT NULL REFERENCES vendors(id) ON DELETE RESTRICT,
        po_number TEXT NOT NULL,
        order_date DATE NOT NULL,
        expected_date DATE,
        status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'partial', 'fulfilled', 'cancelled')),
        notes TEXT,
        is_demo BOOLEAN NOT NULL DEFAULT FALSE,
        entered_by UUID REFERENCES profiles(id),
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        UNIQUE (organization_id, po_number)
      );

      CREATE TABLE IF NOT EXISTS purchase_order_items (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        po_id UUID NOT NULL REFERENCES purchase_orders(id) ON DELETE CASCADE,
        description TEXT NOT NULL,
        category_id UUID REFERENCES vendor_categories(id),
        ordered_qty NUMERIC(14,3) NOT NULL CHECK (ordered_qty > 0),
        unit TEXT NOT NULL CHECK (unit IN ('m', 'kg', 'pcs', 'yard', 'other')),
        estimated_rate_paisa BIGINT NOT NULL DEFAULT 0 CHECK (estimated_rate_paisa >= 0)
      );

      CREATE TABLE IF NOT EXISTS purchase_order_receipts (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
        po_id UUID NOT NULL REFERENCES purchase_orders(id) ON DELETE CASCADE,
        receipt_number TEXT NOT NULL,
        received_date DATE NOT NULL,
        reference TEXT,
        notes TEXT,
        over_receipt_approved BOOLEAN NOT NULL DEFAULT FALSE,
        over_receipt_reason TEXT,
        entered_by UUID REFERENCES profiles(id),
        entered_by_name TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        UNIQUE (organization_id, receipt_number)
      );

      CREATE INDEX IF NOT EXISTS idx_po_receipts_po ON purchase_order_receipts(po_id, received_date DESC);

      CREATE TABLE IF NOT EXISTS purchase_order_receipt_items (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        receipt_id UUID NOT NULL REFERENCES purchase_order_receipts(id) ON DELETE CASCADE,
        po_item_id UUID NOT NULL REFERENCES purchase_order_items(id) ON DELETE CASCADE,
        received_qty NUMERIC(14,3) NOT NULL CHECK (received_qty > 0)
      );

      CREATE INDEX IF NOT EXISTS idx_po_receipt_items_po_item ON purchase_order_receipt_items(po_item_id);

      CREATE TABLE IF NOT EXISTS attachments (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
        entity_type TEXT NOT NULL CHECK (entity_type IN ('purchase_bill', 'payment', 'vendor')),
        entity_id UUID NOT NULL,
        storage_path TEXT NOT NULL,
        file_name TEXT NOT NULL,
        mime_type TEXT NOT NULL,
        size_bytes BIGINT NOT NULL CHECK (size_bytes > 0),
        uploaded_by UUID REFERENCES profiles(id),
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS attachment_blobs (
        attachment_id UUID PRIMARY KEY REFERENCES attachments(id) ON DELETE CASCADE,
        content BYTEA NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS purchase_bills (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
        vendor_id UUID NOT NULL REFERENCES vendors(id) ON DELETE RESTRICT,
        vendor_bill_number TEXT,
        internal_ref TEXT NOT NULL,
        bill_date DATE NOT NULL,
        received_date DATE,
        total_paisa BIGINT NOT NULL CHECK (total_paisa > 0),
        mode TEXT NOT NULL CHECK (mode IN ('simple', 'itemized')),
        primary_category_id UUID REFERENCES vendor_categories(id),
        po_id UUID REFERENCES purchase_orders(id) ON DELETE SET NULL,
        status TEXT NOT NULL DEFAULT 'posted' CHECK (status IN ('posted', 'voided')),
        notes TEXT,
        attachment_id UUID REFERENCES attachments(id) ON DELETE SET NULL,
        void_reason TEXT,
        voided_at TIMESTAMPTZ,
        voided_by UUID REFERENCES profiles(id),
        is_demo BOOLEAN NOT NULL DEFAULT FALSE,
        entered_by UUID REFERENCES profiles(id),
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        UNIQUE (organization_id, internal_ref)
      );

      CREATE INDEX IF NOT EXISTS idx_bills_org_vendor_date ON purchase_bills(organization_id, vendor_id, bill_date DESC);
      CREATE INDEX IF NOT EXISTS idx_bills_org_status ON purchase_bills(organization_id, status);
      CREATE INDEX IF NOT EXISTS idx_bills_org_bill_date ON purchase_bills(organization_id, bill_date DESC);

      CREATE TABLE IF NOT EXISTS purchase_items (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        bill_id UUID NOT NULL REFERENCES purchase_bills(id) ON DELETE CASCADE,
        description TEXT NOT NULL,
        category_id UUID NOT NULL REFERENCES vendor_categories(id),
        quantity NUMERIC(14,3) NOT NULL CHECK (quantity > 0),
        unit TEXT NOT NULL CHECK (unit IN ('m', 'kg', 'pcs', 'yard', 'other')),
        rate_paisa BIGINT NOT NULL CHECK (rate_paisa >= 0),
        line_total_paisa BIGINT NOT NULL CHECK (line_total_paisa >= 0),
        po_item_id UUID REFERENCES purchase_order_items(id) ON DELETE SET NULL
      );

      CREATE INDEX IF NOT EXISTS idx_purchase_items_bill_id ON purchase_items(bill_id);

      CREATE TABLE IF NOT EXISTS payments (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
        vendor_id UUID NOT NULL REFERENCES vendors(id) ON DELETE RESTRICT,
        voucher_number TEXT NOT NULL,
        payment_date DATE NOT NULL,
        amount_paisa BIGINT NOT NULL CHECK (amount_paisa > 0),
        method TEXT NOT NULL CHECK (method IN ('Cash', 'Bank Transfer', 'Cheque', 'Online/Other')),
        reference TEXT,
        notes TEXT,
        attachment_id UUID REFERENCES attachments(id) ON DELETE SET NULL,
        status TEXT NOT NULL DEFAULT 'posted' CHECK (status IN ('posted', 'voided')),
        void_reason TEXT,
        voided_at TIMESTAMPTZ,
        voided_by UUID REFERENCES profiles(id),
        is_demo BOOLEAN NOT NULL DEFAULT FALSE,
        entered_by UUID REFERENCES profiles(id),
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        UNIQUE (organization_id, voucher_number)
      );

      CREATE INDEX IF NOT EXISTS idx_payments_org_vendor_date ON payments(organization_id, vendor_id, payment_date DESC);

      CREATE TABLE IF NOT EXISTS payment_allocations (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
        payment_id UUID NOT NULL REFERENCES payments(id) ON DELETE RESTRICT,
        purchase_bill_id UUID REFERENCES purchase_bills(id) ON DELETE RESTRICT,
        allocated_paisa BIGINT NOT NULL CHECK (allocated_paisa > 0),
        status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'voided')),
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE INDEX IF NOT EXISTS idx_allocations_bill ON payment_allocations(purchase_bill_id, status);
      CREATE INDEX IF NOT EXISTS idx_allocations_payment ON payment_allocations(payment_id, status);

      CREATE TABLE IF NOT EXISTS ledger_entries (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
        vendor_id UUID NOT NULL REFERENCES vendors(id) ON DELETE RESTRICT,
        entry_type TEXT NOT NULL CHECK (entry_type IN ('opening_balance', 'purchase_bill', 'payment', 'reversal', 'adjustment')),
        source_type TEXT NOT NULL CHECK (source_type IN ('opening_balance', 'purchase_bill', 'payment')),
        source_id UUID NOT NULL,
        reference_code TEXT NOT NULL,
        debit_paisa BIGINT NOT NULL DEFAULT 0 CHECK (debit_paisa >= 0),
        credit_paisa BIGINT NOT NULL DEFAULT 0 CHECK (credit_paisa >= 0),
        entry_date DATE NOT NULL,
        description TEXT NOT NULL,
        entered_by UUID REFERENCES profiles(id),
        entered_by_name TEXT NOT NULL,
        is_demo BOOLEAN NOT NULL DEFAULT FALSE,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE INDEX IF NOT EXISTS idx_ledger_org_vendor_date ON ledger_entries(organization_id, vendor_id, entry_date ASC, created_at ASC);

      CREATE TABLE IF NOT EXISTS audit_logs (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
        actor_id UUID REFERENCES profiles(id),
        actor_name TEXT NOT NULL,
        actor_role TEXT NOT NULL,
        action TEXT NOT NULL,
        entity_type TEXT NOT NULL,
        entity_id TEXT,
        before_json JSONB,
        after_json JSONB,
        reason TEXT,
        timestamp TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE INDEX IF NOT EXISTS idx_audit_org_time ON audit_logs(organization_id, timestamp DESC);

      CREATE TABLE IF NOT EXISTS backup_records (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
        backup_type TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('success', 'failed')),
        file_path TEXT,
        size_bytes BIGINT NOT NULL DEFAULT 0,
        record_counts_json JSONB,
        created_by UUID REFERENCES profiles(id),
        created_by_name TEXT NOT NULL,
        note TEXT,
        is_simulated BOOLEAN NOT NULL DEFAULT FALSE,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );

      CREATE TABLE IF NOT EXISTS backup_blobs (
        backup_id UUID PRIMARY KEY REFERENCES backup_records(id) ON DELETE CASCADE,
        content BYTEA NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);

    await seedPostgresIfEmpty(client);
  } finally {
    client.release();
  }
}

async function seedPostgresIfEmpty(client: PoolClient): Promise<void> {
  await client.query("BEGIN");
  try {
    // Prevent race conditions across cold starts using an advisory transaction lock
    await client.query("SELECT pg_advisory_xact_lock(88420261)");

    const orgCountRes = await client.query<{ cnt: number }>(
      "SELECT COUNT(*)::int AS cnt FROM organizations"
    );
    if ((orgCountRes.rows[0]?.cnt ?? 0) > 0) {
      // Existing persistent data detected — ensure demo/admin profiles at least have password hashes if missing
      const missingHashes = await client.query<{ id: string; email: string }>(
        "SELECT id, email FROM profiles WHERE password_hash IS NULL"
      );
      for (const p of missingHashes.rows) {
        if (p.email.toLowerCase() === LOCAL_DEMO_CREDENTIALS.adminEmail.toLowerCase()) {
          await client.query("UPDATE profiles SET password_hash = $1 WHERE id = $2", [
            hashPassword(LOCAL_DEMO_CREDENTIALS.adminPassword),
            p.id,
          ]);
        } else if (p.email.toLowerCase() === LOCAL_DEMO_CREDENTIALS.accountantEmail.toLowerCase()) {
          await client.query("UPDATE profiles SET password_hash = $1 WHERE id = $2", [
            hashPassword(LOCAL_DEMO_CREDENTIALS.accountantPassword),
            p.id,
          ]);
        }
      }
      await client.query("COMMIT");
      return;
    }

    if (process.env.DEMO_MODE === "false") {
      // Clean production bootstrap: Organization + initial Admin/Accountant + Categories (no demo vendors)
      await client.query(
        `INSERT INTO organizations (id, name, currency, timezone, preferences)
         VALUES ($1, 'RCG', 'PKR', 'Asia/Karachi', $2::jsonb)`,
        [DEMO_ORG_ID, JSON.stringify(DEFAULT_ORG_PREFERENCES)]
      );
      await client.query(
        `INSERT INTO profiles (id, organization_id, name, email, password_hash, role, active, can_export)
         VALUES ($1, $2, 'Tariq Mahmood (Admin)', $3, $4, 'admin', TRUE, TRUE),
                ($5, $2, 'Salman Haider (Accountant)', $6, $7, 'accountant', TRUE, TRUE)`,
        [
          DEMO_ADMIN_ID,
          DEMO_ORG_ID,
          LOCAL_DEMO_CREDENTIALS.adminEmail,
          hashPassword(LOCAL_DEMO_CREDENTIALS.adminPassword),
          DEMO_ACCOUNTANT_ID,
          LOCAL_DEMO_CREDENTIALS.accountantEmail,
          hashPassword(LOCAL_DEMO_CREDENTIALS.accountantPassword),
        ]
      );
      const cats = [
        ["00000000-0000-4000-8100-000000000001", "Fabric", "fabric", 1],
        ["00000000-0000-4000-8100-000000000002", "Thread", "thread", 2],
        ["00000000-0000-4000-8100-000000000003", "Buttons", "buttons", 3],
        ["00000000-0000-4000-8100-000000000004", "Embroidery", "embroidery", 4],
        ["00000000-0000-4000-8100-000000000005", "Badges", "badges", 5],
        ["00000000-0000-4000-8100-000000000006", "Other", "other", 6],
      ] as const;
      for (const [id, name, slug, sort] of cats) {
        await client.query(
          `INSERT INTO vendor_categories (id, organization_id, name, slug, active, sort_order, is_demo)
           VALUES ($1, $2, $3, $4, TRUE, $5, FALSE)`,
          [id, DEMO_ORG_ID, name, slug, sort]
        );
      }
      await client.query("COMMIT");
      return;
    }

    // Initial bootstrap with demo dataset using in-memory SQLite seed source
    const memDb = new DatabaseSync(":memory:");
    initializeLocalSqliteSchema(memDb);
    seedDemoDatabase(memDb, true);

    try {
      const orgs = memDb.prepare("SELECT * FROM organizations").all() as Array<Record<string, unknown>>;
      for (const o of orgs) {
        await client.query(
          `INSERT INTO organizations (id, name, currency, timezone, preferences, created_at, updated_at)
           VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7)`,
          [o.id, o.name, o.currency, o.timezone, o.preferences_json, o.created_at, o.updated_at]
        );
      }

      const profiles = memDb.prepare("SELECT * FROM profiles").all() as Array<Record<string, unknown>>;
      for (const p of profiles) {
        await client.query(
          `INSERT INTO profiles (id, organization_id, name, email, password_hash, role, active, can_export, created_at, updated_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
          [
            p.id,
            p.organization_id,
            p.name,
            p.email,
            p.password_hash,
            p.role,
            Boolean(p.active),
            Boolean(p.can_export),
            p.created_at,
            p.updated_at,
          ]
        );
      }

      const categories = memDb.prepare("SELECT * FROM vendor_categories").all() as Array<Record<string, unknown>>;
      for (const c of categories) {
        await client.query(
          `INSERT INTO vendor_categories (id, organization_id, name, slug, active, sort_order, is_demo, created_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
          [c.id, c.organization_id, c.name, c.slug, Boolean(c.active), c.sort_order, Boolean(c.is_demo), c.created_at]
        );
      }

      const vendors = memDb.prepare("SELECT * FROM vendors").all() as Array<Record<string, unknown>>;
      for (const v of vendors) {
        await client.query(
          `INSERT INTO vendors (id, organization_id, name, phone, company, address, notes, status, is_demo, created_by, created_at, updated_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
          [
            v.id,
            v.organization_id,
            v.name,
            v.phone,
            v.company,
            v.address,
            v.notes,
            v.status,
            Boolean(v.is_demo),
            v.created_by,
            v.created_at,
            v.updated_at,
          ]
        );
      }

      const vcl = memDb.prepare("SELECT * FROM vendor_category_links").all() as Array<Record<string, unknown>>;
      for (const link of vcl) {
        await client.query(
          `INSERT INTO vendor_category_links (vendor_id, category_id) VALUES ($1, $2)`,
          [link.vendor_id, link.category_id]
        );
      }

      const obs = memDb.prepare("SELECT * FROM opening_balances").all() as Array<Record<string, unknown>>;
      for (const ob of obs) {
        await client.query(
          `INSERT INTO opening_balances (id, organization_id, vendor_id, amount_paisa, balance_type, effective_date, note, is_demo, entered_by, created_at, updated_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
          [
            ob.id,
            ob.organization_id,
            ob.vendor_id,
            ob.amount_paisa,
            ob.balance_type,
            ob.effective_date,
            ob.note,
            Boolean(ob.is_demo),
            ob.entered_by,
            ob.created_at,
            ob.updated_at,
          ]
        );
      }

      const pos = memDb.prepare("SELECT * FROM purchase_orders").all() as Array<Record<string, unknown>>;
      for (const po of pos) {
        await client.query(
          `INSERT INTO purchase_orders (id, organization_id, vendor_id, po_number, order_date, expected_date, status, notes, is_demo, entered_by, created_at, updated_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
          [
            po.id,
            po.organization_id,
            po.vendor_id,
            po.po_number,
            po.order_date,
            po.expected_date,
            po.status,
            po.notes,
            Boolean(po.is_demo),
            po.entered_by,
            po.created_at,
            po.updated_at,
          ]
        );
      }

      const poItems = memDb.prepare("SELECT * FROM purchase_order_items").all() as Array<Record<string, unknown>>;
      for (const it of poItems) {
        await client.query(
          `INSERT INTO purchase_order_items (id, po_id, description, category_id, ordered_qty, unit, estimated_rate_paisa)
           VALUES ($1, $2, $3, $4, $5, $6, $7)`,
          [it.id, it.po_id, it.description, it.category_id, it.ordered_qty, it.unit, it.estimated_rate_paisa]
        );
      }

      const bills = memDb.prepare("SELECT * FROM purchase_bills").all() as Array<Record<string, unknown>>;
      for (const b of bills) {
        await client.query(
          `INSERT INTO purchase_bills (id, organization_id, vendor_id, vendor_bill_number, internal_ref, bill_date, received_date, total_paisa, mode, primary_category_id, po_id, status, notes, attachment_id, void_reason, voided_at, voided_by, is_demo, entered_by, created_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20)`,
          [
            b.id,
            b.organization_id,
            b.vendor_id,
            b.vendor_bill_number,
            b.internal_ref,
            b.bill_date,
            b.received_date,
            b.total_paisa,
            b.mode,
            b.primary_category_id,
            b.po_id,
            b.status,
            b.notes,
            b.attachment_id,
            b.void_reason,
            b.voided_at,
            b.voided_by,
            Boolean(b.is_demo),
            b.entered_by,
            b.created_at,
          ]
        );
      }

      const billItems = memDb.prepare("SELECT * FROM purchase_items").all() as Array<Record<string, unknown>>;
      for (const it of billItems) {
        await client.query(
          `INSERT INTO purchase_items (id, bill_id, description, category_id, quantity, unit, rate_paisa, line_total_paisa, po_item_id)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
          [it.id, it.bill_id, it.description, it.category_id, it.quantity, it.unit, it.rate_paisa, it.line_total_paisa, it.po_item_id]
        );
      }

      const payments = memDb.prepare("SELECT * FROM payments").all() as Array<Record<string, unknown>>;
      for (const p of payments) {
        await client.query(
          `INSERT INTO payments (id, organization_id, vendor_id, voucher_number, payment_date, amount_paisa, method, reference, notes, attachment_id, status, void_reason, voided_at, voided_by, is_demo, entered_by, created_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17)`,
          [
            p.id,
            p.organization_id,
            p.vendor_id,
            p.voucher_number,
            p.payment_date,
            p.amount_paisa,
            p.method,
            p.reference,
            p.notes,
            p.attachment_id,
            p.status,
            p.void_reason,
            p.voided_at,
            p.voided_by,
            Boolean(p.is_demo),
            p.entered_by,
            p.created_at,
          ]
        );
      }

      const allocs = memDb.prepare("SELECT * FROM payment_allocations").all() as Array<Record<string, unknown>>;
      for (const a of allocs) {
        await client.query(
          `INSERT INTO payment_allocations (id, organization_id, payment_id, purchase_bill_id, allocated_paisa, status, created_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7)`,
          [a.id, a.organization_id, a.payment_id, a.purchase_bill_id, a.allocated_paisa, a.status, a.created_at]
        );
      }

      const ledgers = memDb.prepare("SELECT * FROM ledger_entries").all() as Array<Record<string, unknown>>;
      for (const l of ledgers) {
        await client.query(
          `INSERT INTO ledger_entries (id, organization_id, vendor_id, entry_type, source_type, source_id, reference_code, debit_paisa, credit_paisa, entry_date, description, entered_by, entered_by_name, is_demo, created_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)`,
          [
            l.id,
            l.organization_id,
            l.vendor_id,
            l.entry_type,
            l.source_type,
            l.source_id,
            l.reference_code,
            l.debit_paisa,
            l.credit_paisa,
            l.entry_date,
            l.description,
            l.entered_by,
            l.entered_by_name,
            Boolean(l.is_demo),
            l.created_at,
          ]
        );
      }

      const audits = memDb.prepare("SELECT * FROM audit_logs").all() as Array<Record<string, unknown>>;
      for (const a of audits) {
        await client.query(
          `INSERT INTO audit_logs (id, organization_id, actor_id, actor_name, actor_role, action, entity_type, entity_id, before_json, after_json, reason, timestamp)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10::jsonb, $11, $12)`,
          [
            a.id,
            a.organization_id,
            a.actor_id,
            a.actor_name,
            a.actor_role,
            a.action,
            a.entity_type,
            a.entity_id,
            a.before_json,
            a.after_json,
            a.reason,
            a.timestamp,
          ]
        );
      }

      const backups = memDb.prepare("SELECT * FROM backup_records").all() as Array<Record<string, unknown>>;
      for (const b of backups) {
        await client.query(
          `INSERT INTO backup_records (id, organization_id, backup_type, status, file_path, size_bytes, record_counts_json, created_by, created_by_name, note, is_simulated, created_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9, $10, $11, $12)`,
          [
            b.id,
            b.organization_id,
            b.backup_type,
            b.status,
            b.file_path,
            b.size_bytes,
            b.record_counts_json,
            b.created_by,
            b.created_by_name,
            b.note,
            Boolean(b.is_simulated),
            b.created_at,
          ]
        );
      }
    } finally {
      memDb.close();
    }

    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  }
}

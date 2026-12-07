import type { DatabaseSync } from "node:sqlite";

export function initializeLocalSqliteSchema(db: DatabaseSync): void {
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;

    CREATE TABLE IF NOT EXISTS organizations (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL DEFAULT 'RCG',
      currency TEXT NOT NULL DEFAULT 'PKR',
      timezone TEXT NOT NULL DEFAULT 'Asia/Karachi',
      preferences_json TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS profiles (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('admin', 'accountant')),
      active INTEGER NOT NULL DEFAULT 1,
      can_export INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS vendor_categories (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      slug TEXT NOT NULL,
      active INTEGER NOT NULL DEFAULT 1,
      sort_order INTEGER NOT NULL DEFAULT 0,
      is_demo INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      UNIQUE (organization_id, slug)
    );

    CREATE TABLE IF NOT EXISTS vendors (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      phone TEXT,
      company TEXT,
      address TEXT,
      notes TEXT,
      status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
      is_demo INTEGER NOT NULL DEFAULT 0,
      created_by TEXT REFERENCES profiles(id),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_vendors_org_status ON vendors(organization_id, status);
    CREATE INDEX IF NOT EXISTS idx_vendors_org_name ON vendors(organization_id, name);

    CREATE TABLE IF NOT EXISTS vendor_category_links (
      vendor_id TEXT NOT NULL REFERENCES vendors(id) ON DELETE CASCADE,
      category_id TEXT NOT NULL REFERENCES vendor_categories(id) ON DELETE CASCADE,
      PRIMARY KEY (vendor_id, category_id)
    );

    CREATE TABLE IF NOT EXISTS opening_balances (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
      vendor_id TEXT NOT NULL UNIQUE REFERENCES vendors(id) ON DELETE CASCADE,
      amount_paisa INTEGER NOT NULL CHECK (amount_paisa >= 0),
      balance_type TEXT NOT NULL CHECK (balance_type IN ('payable', 'advance')),
      effective_date TEXT NOT NULL,
      note TEXT,
      is_demo INTEGER NOT NULL DEFAULT 0,
      entered_by TEXT REFERENCES profiles(id),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS purchase_orders (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
      vendor_id TEXT NOT NULL REFERENCES vendors(id) ON DELETE RESTRICT,
      po_number TEXT NOT NULL,
      order_date TEXT NOT NULL,
      expected_date TEXT,
      status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'partial', 'fulfilled', 'cancelled')),
      notes TEXT,
      is_demo INTEGER NOT NULL DEFAULT 0,
      entered_by TEXT REFERENCES profiles(id),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE (organization_id, po_number)
    );

    CREATE TABLE IF NOT EXISTS purchase_order_items (
      id TEXT PRIMARY KEY,
      po_id TEXT NOT NULL REFERENCES purchase_orders(id) ON DELETE CASCADE,
      description TEXT NOT NULL,
      category_id TEXT REFERENCES vendor_categories(id),
      ordered_qty REAL NOT NULL CHECK (ordered_qty > 0),
      unit TEXT NOT NULL CHECK (unit IN ('m', 'kg', 'pcs', 'yard', 'other')),
      estimated_rate_paisa INTEGER NOT NULL DEFAULT 0 CHECK (estimated_rate_paisa >= 0)
    );

    CREATE TABLE IF NOT EXISTS purchase_order_receipts (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
      po_id TEXT NOT NULL REFERENCES purchase_orders(id) ON DELETE CASCADE,
      receipt_number TEXT NOT NULL,
      received_date TEXT NOT NULL,
      reference TEXT,
      notes TEXT,
      over_receipt_approved INTEGER NOT NULL DEFAULT 0,
      over_receipt_reason TEXT,
      entered_by TEXT REFERENCES profiles(id),
      entered_by_name TEXT NOT NULL,
      created_at TEXT NOT NULL,
      UNIQUE (organization_id, receipt_number)
    );

    CREATE INDEX IF NOT EXISTS idx_po_receipts_po ON purchase_order_receipts(po_id, received_date DESC);

    CREATE TABLE IF NOT EXISTS purchase_order_receipt_items (
      id TEXT PRIMARY KEY,
      receipt_id TEXT NOT NULL REFERENCES purchase_order_receipts(id) ON DELETE CASCADE,
      po_item_id TEXT NOT NULL REFERENCES purchase_order_items(id) ON DELETE CASCADE,
      received_qty REAL NOT NULL CHECK (received_qty > 0)
    );

    CREATE INDEX IF NOT EXISTS idx_po_receipt_items_po_item ON purchase_order_receipt_items(po_item_id);

    CREATE TABLE IF NOT EXISTS attachments (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
      entity_type TEXT NOT NULL CHECK (entity_type IN ('purchase_bill', 'payment', 'vendor')),
      entity_id TEXT NOT NULL,
      storage_path TEXT NOT NULL,
      file_name TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      size_bytes INTEGER NOT NULL CHECK (size_bytes > 0),
      uploaded_by TEXT REFERENCES profiles(id),
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS purchase_bills (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
      vendor_id TEXT NOT NULL REFERENCES vendors(id) ON DELETE RESTRICT,
      vendor_bill_number TEXT,
      internal_ref TEXT NOT NULL,
      bill_date TEXT NOT NULL,
      received_date TEXT,
      total_paisa INTEGER NOT NULL CHECK (total_paisa > 0),
      mode TEXT NOT NULL CHECK (mode IN ('simple', 'itemized')),
      primary_category_id TEXT REFERENCES vendor_categories(id),
      po_id TEXT REFERENCES purchase_orders(id) ON DELETE SET NULL,
      status TEXT NOT NULL DEFAULT 'posted' CHECK (status IN ('posted', 'voided')),
      notes TEXT,
      attachment_id TEXT REFERENCES attachments(id) ON DELETE SET NULL,
      void_reason TEXT,
      voided_at TEXT,
      voided_by TEXT REFERENCES profiles(id),
      is_demo INTEGER NOT NULL DEFAULT 0,
      entered_by TEXT REFERENCES profiles(id),
      created_at TEXT NOT NULL,
      UNIQUE (organization_id, internal_ref)
    );

    CREATE INDEX IF NOT EXISTS idx_bills_org_vendor_date ON purchase_bills(organization_id, vendor_id, bill_date DESC);
    CREATE INDEX IF NOT EXISTS idx_bills_org_status ON purchase_bills(organization_id, status);
    CREATE INDEX IF NOT EXISTS idx_bills_org_bill_date ON purchase_bills(organization_id, bill_date DESC);

    CREATE TABLE IF NOT EXISTS purchase_items (
      id TEXT PRIMARY KEY,
      bill_id TEXT NOT NULL REFERENCES purchase_bills(id) ON DELETE CASCADE,
      description TEXT NOT NULL,
      category_id TEXT NOT NULL REFERENCES vendor_categories(id),
      quantity REAL NOT NULL CHECK (quantity > 0),
      unit TEXT NOT NULL CHECK (unit IN ('m', 'kg', 'pcs', 'yard', 'other')),
      rate_paisa INTEGER NOT NULL CHECK (rate_paisa >= 0),
      line_total_paisa INTEGER NOT NULL CHECK (line_total_paisa >= 0),
      po_item_id TEXT REFERENCES purchase_order_items(id) ON DELETE SET NULL
    );

    CREATE INDEX IF NOT EXISTS idx_purchase_items_bill_id ON purchase_items(bill_id);

    CREATE TABLE IF NOT EXISTS payments (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
      vendor_id TEXT NOT NULL REFERENCES vendors(id) ON DELETE RESTRICT,
      voucher_number TEXT NOT NULL,
      payment_date TEXT NOT NULL,
      amount_paisa INTEGER NOT NULL CHECK (amount_paisa > 0),
      method TEXT NOT NULL CHECK (method IN ('Cash', 'Bank Transfer', 'Cheque', 'Online/Other')),
      reference TEXT,
      notes TEXT,
      attachment_id TEXT REFERENCES attachments(id) ON DELETE SET NULL,
      status TEXT NOT NULL DEFAULT 'posted' CHECK (status IN ('posted', 'voided')),
      void_reason TEXT,
      voided_at TEXT,
      voided_by TEXT REFERENCES profiles(id),
      is_demo INTEGER NOT NULL DEFAULT 0,
      entered_by TEXT REFERENCES profiles(id),
      created_at TEXT NOT NULL,
      UNIQUE (organization_id, voucher_number)
    );

    CREATE INDEX IF NOT EXISTS idx_payments_org_vendor_date ON payments(organization_id, vendor_id, payment_date DESC);
    CREATE INDEX IF NOT EXISTS idx_payments_org_payment_date ON payments(organization_id, payment_date DESC);
    CREATE INDEX IF NOT EXISTS idx_attachments_entity ON attachments(organization_id, entity_type, entity_id);

    CREATE TABLE IF NOT EXISTS payment_allocations (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
      payment_id TEXT NOT NULL REFERENCES payments(id) ON DELETE RESTRICT,
      purchase_bill_id TEXT REFERENCES purchase_bills(id) ON DELETE RESTRICT,
      allocated_paisa INTEGER NOT NULL CHECK (allocated_paisa > 0),
      status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'voided')),
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_allocations_bill ON payment_allocations(purchase_bill_id, status);
    CREATE INDEX IF NOT EXISTS idx_allocations_payment ON payment_allocations(payment_id, status);

    CREATE TABLE IF NOT EXISTS ledger_entries (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
      vendor_id TEXT NOT NULL REFERENCES vendors(id) ON DELETE RESTRICT,
      entry_type TEXT NOT NULL CHECK (entry_type IN ('opening_balance', 'purchase_bill', 'payment', 'reversal', 'adjustment')),
      source_type TEXT NOT NULL CHECK (source_type IN ('opening_balance', 'purchase_bill', 'payment')),
      source_id TEXT NOT NULL,
      reference_code TEXT NOT NULL,
      debit_paisa INTEGER NOT NULL DEFAULT 0 CHECK (debit_paisa >= 0),
      credit_paisa INTEGER NOT NULL DEFAULT 0 CHECK (credit_paisa >= 0),
      entry_date TEXT NOT NULL,
      description TEXT NOT NULL,
      entered_by TEXT REFERENCES profiles(id),
      entered_by_name TEXT NOT NULL,
      is_demo INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_ledger_org_vendor_date ON ledger_entries(organization_id, vendor_id, entry_date ASC, created_at ASC);

    CREATE TABLE IF NOT EXISTS audit_logs (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
      actor_id TEXT REFERENCES profiles(id),
      actor_name TEXT NOT NULL,
      actor_role TEXT NOT NULL,
      action TEXT NOT NULL,
      entity_type TEXT NOT NULL,
      entity_id TEXT,
      before_json TEXT,
      after_json TEXT,
      reason TEXT,
      timestamp TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_audit_org_time ON audit_logs(organization_id, timestamp DESC);

    CREATE TABLE IF NOT EXISTS backup_records (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
      backup_type TEXT NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('success', 'failed')),
      file_path TEXT,
      size_bytes INTEGER NOT NULL DEFAULT 0,
      record_counts_json TEXT,
      created_by TEXT REFERENCES profiles(id),
      created_by_name TEXT NOT NULL,
      note TEXT,
      is_simulated INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );
  `);
}

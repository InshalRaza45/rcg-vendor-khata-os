-- RCG Purchasing & Vendor Khata OS
-- Migration 001: Initial PostgreSQL Schema (Supabase compatible)

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- 1. Organizations
CREATE TABLE IF NOT EXISTS organizations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL DEFAULT 'RCG',
  currency TEXT NOT NULL DEFAULT 'PKR',
  timezone TEXT NOT NULL DEFAULT 'Asia/Karachi',
  preferences JSONB NOT NULL DEFAULT '{
    "debitLabel": "Debit / Purchase",
    "creditLabel": "Credit / Payment",
    "allowMultipleCategoriesPerVendor": true,
    "requireVendorBillNumber": false,
    "enablePurchaseOrders": true,
    "autoAllocateOldestFirst": true,
    "agingThresholds": [30, 60, 90],
    "receiptHeaderNote": "RCG Factory Purchasing & Vendor Khata",
    "openingBalanceFormat": "signed_with_type"
  }'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. Profiles (linked to auth.users in Supabase)
CREATE TABLE IF NOT EXISTS profiles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  auth_user_id UUID UNIQUE,
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  role TEXT NOT NULL CHECK (role IN ('admin', 'accountant')),
  active BOOLEAN NOT NULL DEFAULT TRUE,
  can_export BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 3. Vendor Categories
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

-- 4. Vendors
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

-- 5. Vendor Category Links (many-to-many)
CREATE TABLE IF NOT EXISTS vendor_category_links (
  vendor_id UUID NOT NULL REFERENCES vendors(id) ON DELETE CASCADE,
  category_id UUID NOT NULL REFERENCES vendor_categories(id) ON DELETE CASCADE,
  PRIMARY KEY (vendor_id, category_id)
);

-- 6. Opening Balances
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

-- 7. Purchase Orders (Optional module)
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

-- 8. Attachments (Private Storage Metadata)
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

-- 9. Purchase Bills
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

-- 10. Purchase Items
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

-- 11. Payments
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

-- 12. Payment Allocations (purchase_bill_id NULL = unallocated vendor advance)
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

-- 13. Ledger Entries (Immutable Append-Only)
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

-- 14. Audit Logs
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

-- 15. Backup Records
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

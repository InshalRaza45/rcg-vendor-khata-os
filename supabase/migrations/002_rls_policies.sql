-- RCG Purchasing & Vendor Khata OS
-- Migration 002: Row Level Security (RLS) & Transactional RPC Helpers

-- Helper functions for current user's organization & role
CREATE OR REPLACE FUNCTION public.rcg_current_org_id()
RETURNS UUID
LANGUAGE sql
STABLE
SECURITY DEFINER
AS $$
  SELECT organization_id FROM public.profiles
  WHERE auth_user_id = auth.uid() AND active = TRUE
  LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION public.rcg_current_role()
RETURNS TEXT
LANGUAGE sql
STABLE
SECURITY DEFINER
AS $$
  SELECT role FROM public.profiles
  WHERE auth_user_id = auth.uid() AND active = TRUE
  LIMIT 1;
$$;

-- Enable RLS on every business table
ALTER TABLE organizations ENABLE ROW LEVEL SECURITY;
ALTER TABLE profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE vendor_categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE vendors ENABLE ROW LEVEL SECURITY;
ALTER TABLE vendor_category_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE opening_balances ENABLE ROW LEVEL SECURITY;
ALTER TABLE purchase_orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE purchase_order_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE attachments ENABLE ROW LEVEL SECURITY;
ALTER TABLE purchase_bills ENABLE ROW LEVEL SECURITY;
ALTER TABLE purchase_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE payment_allocations ENABLE ROW LEVEL SECURITY;
ALTER TABLE ledger_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE backup_records ENABLE ROW LEVEL SECURITY;

-- Organizations: org members can read; only admin can update
CREATE POLICY org_select ON organizations FOR SELECT
  USING (id = public.rcg_current_org_id());
CREATE POLICY org_update_admin ON organizations FOR UPDATE
  USING (id = public.rcg_current_org_id() AND public.rcg_current_role() = 'admin');

-- Profiles: members can read own org; only admin can insert/update/manage roles
CREATE POLICY profiles_select ON profiles FOR SELECT
  USING (organization_id = public.rcg_current_org_id());
CREATE POLICY profiles_admin_insert ON profiles FOR INSERT
  WITH CHECK (organization_id = public.rcg_current_org_id() AND public.rcg_current_role() = 'admin');
CREATE POLICY profiles_admin_update ON profiles FOR UPDATE
  USING (organization_id = public.rcg_current_org_id() AND public.rcg_current_role() = 'admin');

-- Vendor categories: all org members read; only admin writes
CREATE POLICY categories_select ON vendor_categories FOR SELECT
  USING (organization_id = public.rcg_current_org_id());
CREATE POLICY categories_admin_write ON vendor_categories FOR ALL
  USING (organization_id = public.rcg_current_org_id() AND public.rcg_current_role() = 'admin');

-- Vendors & links: org members read & insert/update
CREATE POLICY vendors_select ON vendors FOR SELECT
  USING (organization_id = public.rcg_current_org_id());
CREATE POLICY vendors_insert ON vendors FOR INSERT
  WITH CHECK (organization_id = public.rcg_current_org_id());
CREATE POLICY vendors_update ON vendors FOR UPDATE
  USING (organization_id = public.rcg_current_org_id());

CREATE POLICY vendor_links_select ON vendor_category_links FOR SELECT
  USING (EXISTS (SELECT 1 FROM vendors v WHERE v.id = vendor_id AND v.organization_id = public.rcg_current_org_id()));
CREATE POLICY vendor_links_write ON vendor_category_links FOR ALL
  USING (EXISTS (SELECT 1 FROM vendors v WHERE v.id = vendor_id AND v.organization_id = public.rcg_current_org_id()));

-- Opening balances, POs, Bills, Items, Payments, Allocations, Ledger, Attachments
CREATE POLICY opening_org ON opening_balances FOR ALL
  USING (organization_id = public.rcg_current_org_id());

CREATE POLICY po_org ON purchase_orders FOR ALL
  USING (organization_id = public.rcg_current_org_id());

CREATE POLICY po_items_org ON purchase_order_items FOR ALL
  USING (EXISTS (SELECT 1 FROM purchase_orders p WHERE p.id = po_id AND p.organization_id = public.rcg_current_org_id()));

CREATE POLICY attachments_org ON attachments FOR ALL
  USING (organization_id = public.rcg_current_org_id());

CREATE POLICY bills_select ON purchase_bills FOR SELECT
  USING (organization_id = public.rcg_current_org_id());
CREATE POLICY bills_insert ON purchase_bills FOR INSERT
  WITH CHECK (organization_id = public.rcg_current_org_id());
CREATE POLICY bills_void_update ON purchase_bills FOR UPDATE
  USING (organization_id = public.rcg_current_org_id());

CREATE POLICY bill_items_org ON purchase_items FOR SELECT
  USING (EXISTS (SELECT 1 FROM purchase_bills b WHERE b.id = bill_id AND b.organization_id = public.rcg_current_org_id()));
CREATE POLICY bill_items_insert ON purchase_items FOR INSERT
  WITH CHECK (EXISTS (SELECT 1 FROM purchase_bills b WHERE b.id = bill_id AND b.organization_id = public.rcg_current_org_id()));

CREATE POLICY payments_select ON payments FOR SELECT
  USING (organization_id = public.rcg_current_org_id());
CREATE POLICY payments_insert ON payments FOR INSERT
  WITH CHECK (organization_id = public.rcg_current_org_id());
CREATE POLICY payments_void_update ON payments FOR UPDATE
  USING (organization_id = public.rcg_current_org_id());

CREATE POLICY allocations_select ON payment_allocations FOR SELECT
  USING (organization_id = public.rcg_current_org_id());
CREATE POLICY allocations_insert ON payment_allocations FOR INSERT
  WITH CHECK (organization_id = public.rcg_current_org_id());
CREATE POLICY allocations_update ON payment_allocations FOR UPDATE
  USING (organization_id = public.rcg_current_org_id());

-- Ledger entries: append-only (no DELETE policy)
CREATE POLICY ledger_select ON ledger_entries FOR SELECT
  USING (organization_id = public.rcg_current_org_id());
CREATE POLICY ledger_insert ON ledger_entries FOR INSERT
  WITH CHECK (organization_id = public.rcg_current_org_id());

-- Audit logs: Admin read; all org members insert via server
CREATE POLICY audit_select_admin ON audit_logs FOR SELECT
  USING (organization_id = public.rcg_current_org_id() AND public.rcg_current_role() = 'admin');
CREATE POLICY audit_insert ON audit_logs FOR INSERT
  WITH CHECK (organization_id = public.rcg_current_org_id());

-- Backup records: Admin only
CREATE POLICY backups_admin ON backup_records FOR ALL
  USING (organization_id = public.rcg_current_org_id() AND public.rcg_current_role() = 'admin');

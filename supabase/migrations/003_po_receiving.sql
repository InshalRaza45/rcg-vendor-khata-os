-- RCG Purchasing & Vendor Khata OS
-- Migration 003: Purchase Order Goods Receipts & Receiving History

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

ALTER TABLE purchase_order_receipts ENABLE ROW LEVEL SECURITY;
ALTER TABLE purchase_order_receipt_items ENABLE ROW LEVEL SECURITY;

CREATE POLICY po_receipts_org ON purchase_order_receipts FOR ALL
  USING (organization_id = public.rcg_current_org_id());

CREATE POLICY po_receipt_items_org ON purchase_order_receipt_items FOR ALL
  USING (EXISTS (
    SELECT 1 FROM purchase_order_receipts r
    WHERE r.id = receipt_id AND r.organization_id = public.rcg_current_org_id()
  ));

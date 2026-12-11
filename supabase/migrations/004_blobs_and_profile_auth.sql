-- RCG Purchasing & Vendor Khata OS
-- Migration 004: Password hash column for PostgreSQL server auth + persistent attachment/backup blobs

ALTER TABLE profiles
  ADD COLUMN IF NOT EXISTS password_hash TEXT;

CREATE TABLE IF NOT EXISTS attachment_blobs (
  attachment_id UUID PRIMARY KEY REFERENCES attachments(id) ON DELETE CASCADE,
  content BYTEA NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS backup_blobs (
  backup_id UUID PRIMARY KEY REFERENCES backup_records(id) ON DELETE CASCADE,
  content BYTEA NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE attachment_blobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE backup_blobs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS attachment_blobs_org ON attachment_blobs;
CREATE POLICY attachment_blobs_org ON attachment_blobs FOR ALL
  USING (EXISTS (
    SELECT 1 FROM attachments a
    WHERE a.id = attachment_id AND a.organization_id = public.rcg_current_org_id()
  ));

DROP POLICY IF EXISTS backup_blobs_admin ON backup_blobs;
CREATE POLICY backup_blobs_admin ON backup_blobs FOR ALL
  USING (
    public.rcg_current_role() = 'admin'
    AND EXISTS (
      SELECT 1 FROM backup_records br
      WHERE br.id = backup_id AND br.organization_id = public.rcg_current_org_id()
    )
  );

import crypto from "node:crypto";
import JSZip from "jszip";
import type { PoolClient } from "pg";
import {
  calculateBillTotalPaisa,
  calculateItemLineTotalPaisa,
  classifyAgingBucket,
  computeRunningLedger,
  signedOpeningBalancePaisa,
  validatePaymentAllocations,
  type RawLedgerRow,
} from "@/lib/accounting/math";
import {
  assertAdmin,
  hashPassword,
  verifyPassword,
} from "@/lib/auth/session";
import { ensurePostgresReady } from "@/lib/db/postgres-schema";
import type {
  AgingReportRow,
  AuditFilterParams,
  BillFilterParams,
  CreateBillInput,
  CreatePaymentInput,
  CreatePOInput,
  DataRepository,
  PaginatedResult,
  PaymentFilterParams,
  POFilterParams,
  ReceivePOInput,
  UpdateBillInput,
  UpdatePOInput,
  UpdateVendorInput,
  VendorFilterParams,
  CreateVendorInput,
} from "@/lib/db/repository";
import { DEFAULT_ORG_PREFERENCES } from "@/lib/db/seed-data";
import { todayDatePK } from "@/lib/format";
import type {
  AttachmentRecord,
  AuditLogEntry,
  BackupRecord,
  BalanceType,
  DashboardStats,
  DataMode,
  LedgerEntry,
  OpeningBalance,
  Organization,
  OrganizationPreferences,
  Payment,
  PurchaseBill,
  PurchaseItem,
  PurchaseOrder,
  PurchaseOrderDetail,
  PurchaseOrderItem,
  PurchaseOrderReceipt,
  PurchaseOrderReceiptItem,
  SessionUser,
  UserProfile,
  UserRole,
  Vendor,
  VendorCategory,
  VendorSummary,
} from "@/types/domain";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isUuid(val: string | null | undefined): val is string {
  return typeof val === "string" && UUID_RE.test(val.trim());
}

function slugify(name: string): string {
  return name
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

function toIsoString(val: unknown): string {
  if (!val) return new Date().toISOString();
  if (val instanceof Date) return val.toISOString();
  return String(val);
}

function toDateStr(val: unknown): string {
  if (!val) return "";
  if (val instanceof Date) return val.toISOString().slice(0, 10);
  return String(val).slice(0, 10);
}

function toNum(val: unknown): number {
  if (val === null || val === undefined) return 0;
  const n = Number(val);
  return Number.isFinite(n) ? n : 0;
}

function hashLockKey(key: string): number {
  let h = 0;
  for (let i = 0; i < key.length; i++) {
    h = ((h << 5) - h + key.charCodeAt(i)) | 0;
  }
  return h;
}

export class PostgresRepository implements DataRepository {
  getMode(): DataMode {
    return "postgres";
  }

  private async withTx<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
    const pool = await ensurePostgresReady();
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const res = await fn(client);
      await client.query("COMMIT");
      return res;
    } catch (err) {
      await client.query("ROLLBACK").catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  }

  private async generateSequenceRef(
    client: PoolClient,
    orgId: string,
    table: "purchase_bills" | "payments" | "purchase_orders" | "purchase_order_receipts",
    column: "internal_ref" | "voucher_number" | "po_number" | "receipt_number",
    prefix: string
  ): Promise<string> {
    await client.query("SELECT pg_advisory_xact_lock($1)", [hashLockKey(`${orgId}:${table}:${prefix}`)]);
    const year = todayDatePK().slice(0, 4);
    const likePattern = `${prefix}-${year}-%`;
    const rows = await client.query<{ code: string }>(
      `SELECT ${column} AS code FROM ${table} WHERE organization_id = $1 AND ${column} LIKE $2`,
      [orgId, likePattern]
    );
    let maxSeq = 0;
    for (const r of rows.rows) {
      const parts = r.code.split("-");
      const num = Number(parts[parts.length - 1]);
      if (Number.isInteger(num) && num > maxSeq) maxSeq = num;
    }
    return `${prefix}-${year}-${String(maxSeq + 1).padStart(4, "0")}`;
  }

  private async insertAudit(
    client: PoolClient,
    actor: SessionUser,
    action: string,
    entityType: string,
    entityId: string | null,
    beforeData: unknown,
    afterData: unknown,
    reason?: string | null
  ): Promise<void> {
    await client.query(
      `INSERT INTO audit_logs (id, organization_id, actor_id, actor_name, actor_role, action, entity_type, entity_id, before_json, after_json, reason, timestamp)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10::jsonb, $11, NOW())`,
      [
        crypto.randomUUID(),
        actor.organizationId,
        actor.id,
        actor.name,
        actor.role,
        action,
        entityType,
        entityId,
        beforeData !== undefined && beforeData !== null ? JSON.stringify(beforeData) : null,
        afterData !== undefined && afterData !== null ? JSON.stringify(afterData) : null,
        reason ?? null,
      ]
    );
  }

  private async getCategoriesMap(client: PoolClient, orgId: string): Promise<Map<string, VendorCategory>> {
    const res = await client.query<{
      id: string;
      organization_id: string;
      name: string;
      slug: string;
      active: boolean;
      sort_order: number;
      is_demo: boolean;
    }>(
      `SELECT id, organization_id, name, slug, active, sort_order, is_demo
       FROM vendor_categories WHERE organization_id = $1 ORDER BY sort_order ASC, name ASC`,
      [orgId]
    );
    const map = new Map<string, VendorCategory>();
    for (const r of res.rows) {
      map.set(r.id, {
        id: r.id,
        organizationId: r.organization_id,
        name: r.name,
        slug: r.slug,
        active: Boolean(r.active),
        sortOrder: toNum(r.sort_order),
        isDemo: Boolean(r.is_demo),
      });
    }
    return map;
  }

  private async recalculatePoStatus(client: PoolClient, poId: string): Promise<void> {
    const poRes = await client.query<{ status: PurchaseOrder["status"] }>(
      `SELECT status FROM purchase_orders WHERE id = $1`,
      [poId]
    );
    const po = poRes.rows[0];
    if (!po || po.status === "cancelled") return;

    const itemRes = await client.query<{
      ordered_qty: string | number;
      received_qty: string | number;
    }>(
      `SELECT poi.ordered_qty,
              (COALESCE((
                SELECT SUM(pi.quantity)
                FROM purchase_items pi
                JOIN purchase_bills pb ON pb.id = pi.bill_id
                WHERE pi.po_item_id = poi.id AND pb.status = 'posted'
              ), 0)
              +
              COALESCE((
                SELECT SUM(pri.received_qty)
                FROM purchase_order_receipt_items pri
                WHERE pri.po_item_id = poi.id
              ), 0)) AS received_qty
       FROM purchase_order_items poi
       WHERE poi.po_id = $1`,
      [poId]
    );
    if (itemRes.rows.length === 0) return;
    const anyReceived = itemRes.rows.some((r) => toNum(r.received_qty) > 0);
    const allFulfilled = itemRes.rows.every((r) => toNum(r.received_qty) + 1e-6 >= toNum(r.ordered_qty));
    const nextStatus: PurchaseOrder["status"] = allFulfilled
      ? "fulfilled"
      : anyReceived
      ? "partial"
      : "open";
    await client.query(`UPDATE purchase_orders SET status = $1, updated_at = NOW() WHERE id = $2`, [
      nextStatus,
      poId,
    ]);
  }

  private async hydrateVendorSummaries(
    client: PoolClient,
    orgId: string,
    vendors: Array<{
      id: string;
      organization_id: string;
      name: string;
      phone: string | null;
      company: string | null;
      address: string | null;
      notes: string | null;
      status: "active" | "inactive";
      is_demo: boolean;
      created_by: string | null;
      created_at: unknown;
      updated_at: unknown;
    }>
  ): Promise<VendorSummary[]> {
    if (vendors.length === 0) return [];
    const vendorIds = vendors.map((v) => v.id);
    const catMap = await this.getCategoriesMap(client, orgId);

    const [linksRes, obRes, billsRes, payRes, ledgerRes] = await Promise.all([
      client.query<{ vendor_id: string; category_id: string }>(
        `SELECT vendor_id, category_id FROM vendor_category_links WHERE vendor_id = ANY($1::uuid[])`,
        [vendorIds]
      ),
      client.query<{ vendor_id: string; amount_paisa: number; balance_type: BalanceType }>(
        `SELECT vendor_id, amount_paisa, balance_type FROM opening_balances WHERE vendor_id = ANY($1::uuid[])`,
        [vendorIds]
      ),
      client.query<{
        vendor_id: string;
        total_purchases: number;
        unpaid_count: number;
        unpaid_total: number;
      }>(
        `SELECT b.vendor_id,
                COALESCE(SUM(b.total_paisa), 0) AS total_purchases,
                SUM(CASE WHEN b.total_paisa > COALESCE(alloc.amt, 0) THEN 1 ELSE 0 END)::int AS unpaid_count,
                COALESCE(SUM(GREATEST(0, b.total_paisa - COALESCE(alloc.amt, 0))), 0) AS unpaid_total
         FROM purchase_bills b
         LEFT JOIN (
           SELECT purchase_bill_id, SUM(allocated_paisa) AS amt
           FROM payment_allocations
           WHERE status = 'active' AND purchase_bill_id IS NOT NULL
           GROUP BY purchase_bill_id
         ) alloc ON alloc.purchase_bill_id = b.id
         WHERE b.vendor_id = ANY($1::uuid[]) AND b.status = 'posted'
         GROUP BY b.vendor_id`,
        [vendorIds]
      ),
      client.query<{
        vendor_id: string;
        total_payments: number;
        unallocated_advance: number;
      }>(
        `SELECT p.vendor_id,
                COALESCE(SUM(p.amount_paisa), 0) AS total_payments,
                COALESCE(SUM(COALESCE(adv.amt, 0)), 0) AS unallocated_advance
         FROM payments p
         LEFT JOIN (
           SELECT payment_id, SUM(allocated_paisa) AS amt
           FROM payment_allocations
           WHERE status = 'active' AND purchase_bill_id IS NULL
           GROUP BY payment_id
         ) adv ON adv.payment_id = p.id
         WHERE p.vendor_id = ANY($1::uuid[]) AND p.status = 'posted'
         GROUP BY p.vendor_id`,
        [vendorIds]
      ),
      client.query<{
        vendor_id: string;
        net_balance: number;
        latest_date: string | null;
      }>(
        `SELECT vendor_id,
                COALESCE(SUM(debit_paisa - credit_paisa), 0) AS net_balance,
                MAX(entry_date) AS latest_date
         FROM ledger_entries
         WHERE vendor_id = ANY($1::uuid[])
         GROUP BY vendor_id`,
        [vendorIds]
      ),
    ]);

    const catsByVendor = new Map<string, VendorCategory[]>();
    for (const l of linksRes.rows) {
      const cat = catMap.get(l.category_id);
      if (!cat) continue;
      const arr = catsByVendor.get(l.vendor_id) ?? [];
      arr.push(cat);
      catsByVendor.set(l.vendor_id, arr);
    }
    const obMap = new Map(
      obRes.rows.map((r) => [r.vendor_id, signedOpeningBalancePaisa(toNum(r.amount_paisa), r.balance_type)])
    );
    const billMap = new Map(billsRes.rows.map((r) => [r.vendor_id, r]));
    const payMap = new Map(payRes.rows.map((r) => [r.vendor_id, r]));
    const ledgerMap = new Map(ledgerRes.rows.map((r) => [r.vendor_id, r]));

    return vendors.map((v) => {
      const b = billMap.get(v.id);
      const p = payMap.get(v.id);
      const l = ledgerMap.get(v.id);
      return {
        id: v.id,
        organizationId: v.organization_id,
        name: v.name,
        phone: v.phone,
        company: v.company,
        address: v.address,
        notes: v.notes,
        status: v.status,
        isDemo: Boolean(v.is_demo),
        createdBy: v.created_by,
        createdAt: toIsoString(v.created_at),
        updatedAt: toIsoString(v.updated_at),
        categories: catsByVendor.get(v.id) ?? [],
        openingBalancePaisa: obMap.get(v.id) ?? 0,
        totalPurchasesPaisa: toNum(b?.total_purchases),
        totalPaymentsPaisa: toNum(p?.total_payments),
        currentBalancePaisa: toNum(l?.net_balance),
        unpaidBillsCount: toNum(b?.unpaid_count),
        unpaidBillsTotalPaisa: toNum(b?.unpaid_total),
        unallocatedAdvancePaisa: toNum(p?.unallocated_advance),
        latestTransactionDate: l?.latest_date ? toDateStr(l.latest_date) : null,
      };
    });
  }

  // ---------------- AUTH & USERS ----------------
  async authenticateLocal(email: string, password: string): Promise<SessionUser | null> {
    const pool = await ensurePostgresReady();
    const res = await pool.query<{
      id: string;
      organization_id: string;
      name: string;
      email: string;
      password_hash: string | null;
      role: UserRole;
      active: boolean;
      can_export: boolean;
    }>(
      `SELECT id, organization_id, name, email, password_hash, role, active, can_export
       FROM profiles WHERE LOWER(email) = LOWER($1) LIMIT 1`,
      [email.trim()]
    );
    const row = res.rows[0];
    if (!row || !row.active || !row.password_hash) return null;
    if (!verifyPassword(password, row.password_hash)) return null;

    const user: SessionUser = {
      id: row.id,
      organizationId: row.organization_id,
      name: row.name,
      email: row.email,
      role: row.role,
      canExport: Boolean(row.can_export),
      active: Boolean(row.active),
    };
    await this.recordAuditEvent(user, "login", "user", user.id, null, { email: user.email }, "User signed in");
    return user;
  }

  async getSessionUserById(userId: string, orgId: string): Promise<SessionUser | null> {
    if (!isUuid(userId) || !isUuid(orgId)) return null;
    const pool = await ensurePostgresReady();
    const res = await pool.query<{
      id: string;
      organization_id: string;
      name: string;
      email: string;
      role: UserRole;
      active: boolean;
      can_export: boolean;
    }>(
      `SELECT id, organization_id, name, email, role, active, can_export
       FROM profiles WHERE id = $1 AND organization_id = $2 LIMIT 1`,
      [userId, orgId]
    );
    const row = res.rows[0];
    if (!row || !row.active) return null;
    return {
      id: row.id,
      organizationId: row.organization_id,
      name: row.name,
      email: row.email,
      role: row.role,
      canExport: Boolean(row.can_export),
      active: Boolean(row.active),
    };
  }

  async listUsers(orgId: string): Promise<UserProfile[]> {
    const pool = await ensurePostgresReady();
    const res = await pool.query<{
      id: string;
      organization_id: string;
      name: string;
      email: string;
      role: UserRole;
      active: boolean;
      can_export: boolean;
      created_at: unknown;
      updated_at: unknown;
    }>(`SELECT id, organization_id, name, email, role, active, can_export, created_at, updated_at FROM profiles WHERE organization_id = $1 ORDER BY name ASC`, [orgId]);
    return res.rows.map((r) => ({
      id: r.id,
      organizationId: r.organization_id,
      name: r.name,
      email: r.email,
      role: r.role,
      active: Boolean(r.active),
      canExport: Boolean(r.can_export),
      createdAt: toIsoString(r.created_at),
      updatedAt: toIsoString(r.updated_at),
    }));
  }

  async createUser(
    actor: SessionUser,
    input: { name: string; email: string; role: UserRole; canExport: boolean; password: string }
  ): Promise<UserProfile> {
    assertAdmin(actor);
    return this.withTx(async (client) => {
      const existing = await client.query(`SELECT id FROM profiles WHERE LOWER(email) = LOWER($1)`, [
        input.email.trim(),
      ]);
      if (existing.rows.length > 0) {
        throw new Error("A user with this email already exists");
      }
      const id = crypto.randomUUID();
      const res = await client.query<{ created_at: unknown; updated_at: unknown }>(
        `INSERT INTO profiles (id, organization_id, name, email, password_hash, role, active, can_export, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, TRUE, $7, NOW(), NOW())
         RETURNING created_at, updated_at`,
        [
          id,
          actor.organizationId,
          input.name.trim(),
          input.email.trim().toLowerCase(),
          hashPassword(input.password),
          input.role,
          input.canExport,
        ]
      );
      await this.insertAudit(
        client,
        actor,
        "create",
        "user",
        id,
        null,
        { name: input.name, email: input.email, role: input.role, canExport: input.canExport },
        "Created user account"
      );
      return {
        id,
        organizationId: actor.organizationId,
        name: input.name.trim(),
        email: input.email.trim().toLowerCase(),
        role: input.role,
        active: true,
        canExport: input.canExport,
        createdAt: toIsoString(res.rows[0]?.created_at),
        updatedAt: toIsoString(res.rows[0]?.updated_at),
      };
    });
  }

  async updateUser(
    actor: SessionUser,
    targetUserId: string,
    input: { role?: UserRole; active?: boolean; canExport?: boolean; name?: string; reason: string }
  ): Promise<UserProfile> {
    assertAdmin(actor);
    if (!isUuid(targetUserId)) throw new Error("User not found");
    return this.withTx(async (client) => {
      const prevRes = await client.query<{
        id: string;
        organization_id: string;
        name: string;
        email: string;
        role: UserRole;
        active: boolean;
        can_export: boolean;
      }>(`SELECT * FROM profiles WHERE id = $1 AND organization_id = $2`, [
        targetUserId,
        actor.organizationId,
      ]);
      const prev = prevRes.rows[0];
      if (!prev) throw new Error("User not found");
      if (targetUserId === actor.id && input.active === false) {
        throw new Error("You cannot deactivate your own Admin account");
      }
      if (targetUserId === actor.id && input.role === "accountant") {
        throw new Error("You cannot downgrade your own Admin role");
      }
      const nextName = input.name?.trim() || prev.name;
      const nextRole = input.role ?? prev.role;
      const nextActive = input.active ?? prev.active;
      const nextExport = input.canExport ?? prev.can_export;

      const updRes = await client.query<{ created_at: unknown; updated_at: unknown }>(
        `UPDATE profiles SET name = $1, role = $2, active = $3, can_export = $4, updated_at = NOW()
         WHERE id = $5 AND organization_id = $6 RETURNING created_at, updated_at`,
        [nextName, nextRole, nextActive, nextExport, targetUserId, actor.organizationId]
      );
      await this.insertAudit(
        client,
        actor,
        "permission_change",
        "user",
        targetUserId,
        { role: prev.role, active: prev.active, canExport: prev.can_export, name: prev.name },
        { role: nextRole, active: nextActive, canExport: nextExport, name: nextName },
        input.reason
      );
      return {
        id: prev.id,
        organizationId: prev.organization_id,
        name: nextName,
        email: prev.email,
        role: nextRole,
        active: nextActive,
        canExport: nextExport,
        createdAt: toIsoString(updRes.rows[0]?.created_at),
        updatedAt: toIsoString(updRes.rows[0]?.updated_at),
      };
    });
  }

  // ---------------- ORGANIZATION & CATEGORIES ----------------
  async getOrganization(orgId: string): Promise<Organization> {
    const pool = await ensurePostgresReady();
    const res = await pool.query<{
      id: string;
      name: string;
      currency: string;
      timezone: string;
      preferences: Partial<OrganizationPreferences> | string;
    }>(`SELECT id, name, currency, timezone, preferences FROM organizations WHERE id = $1`, [orgId]);
    const row = res.rows[0];
    if (!row) throw new Error("Organization not found");
    const parsedPrefs =
      typeof row.preferences === "string"
        ? (JSON.parse(row.preferences) as Partial<OrganizationPreferences>)
        : row.preferences || {};
    return {
      id: row.id,
      name: row.name,
      currency: row.currency,
      timezone: row.timezone,
      preferences: { ...DEFAULT_ORG_PREFERENCES, ...parsedPrefs },
    };
  }

  async updateOrganizationPreferences(
    actor: SessionUser,
    preferences: OrganizationPreferences
  ): Promise<Organization> {
    assertAdmin(actor);
    const before = await this.getOrganization(actor.organizationId);
    await this.withTx(async (client) => {
      await client.query(
        `UPDATE organizations SET preferences = $1::jsonb, updated_at = NOW() WHERE id = $2`,
        [JSON.stringify(preferences), actor.organizationId]
      );
      await this.insertAudit(
        client,
        actor,
        "settings_update",
        "organization",
        actor.organizationId,
        before.preferences,
        preferences,
        "Updated organization & khata preferences"
      );
    });
    return this.getOrganization(actor.organizationId);
  }

  async listCategories(orgId: string, includeInactive = false): Promise<VendorCategory[]> {
    const pool = await ensurePostgresReady();
    const res = await pool.query<{
      id: string;
      organization_id: string;
      name: string;
      slug: string;
      active: boolean;
      sort_order: number;
      is_demo: boolean;
    }>(
      `SELECT id, organization_id, name, slug, active, sort_order, is_demo
       FROM vendor_categories WHERE organization_id = $1 ${
         includeInactive ? "" : "AND active = TRUE"
       } ORDER BY sort_order ASC, name ASC`,
      [orgId]
    );
    return res.rows.map((r) => ({
      id: r.id,
      organizationId: r.organization_id,
      name: r.name,
      slug: r.slug,
      active: Boolean(r.active),
      sortOrder: toNum(r.sort_order),
      isDemo: Boolean(r.is_demo),
    }));
  }

  async createCategory(actor: SessionUser, name: string): Promise<VendorCategory> {
    assertAdmin(actor);
    return this.withTx(async (client) => {
      const slug = slugify(name);
      if (!slug) throw new Error("Invalid category name");
      const dup = await client.query(
        `SELECT id FROM vendor_categories WHERE organization_id = $1 AND slug = $2`,
        [actor.organizationId, slug]
      );
      if (dup.rows.length > 0) throw new Error(`Category "${name}" already exists`);
      const maxSort = await client.query<{ m: number }>(
        `SELECT COALESCE(MAX(sort_order), 0)::int AS m FROM vendor_categories WHERE organization_id = $1`,
        [actor.organizationId]
      );
      const id = crypto.randomUUID();
      const sortOrder = toNum(maxSort.rows[0]?.m) + 1;
      await client.query(
        `INSERT INTO vendor_categories (id, organization_id, name, slug, active, sort_order, is_demo, created_at)
         VALUES ($1, $2, $3, $4, TRUE, $5, FALSE, NOW())`,
        [id, actor.organizationId, name.trim(), slug, sortOrder]
      );
      await this.insertAudit(
        client,
        actor,
        "create",
        "vendor_category",
        id,
        null,
        { name: name.trim(), slug },
        "Added vendor category"
      );
      return {
        id,
        organizationId: actor.organizationId,
        name: name.trim(),
        slug,
        active: true,
        sortOrder,
        isDemo: false,
      };
    });
  }

  async toggleCategory(actor: SessionUser, categoryId: string, active: boolean): Promise<VendorCategory> {
    assertAdmin(actor);
    if (!isUuid(categoryId)) throw new Error("Category not found");
    return this.withTx(async (client) => {
      const prevRes = await client.query<{
        id: string;
        organization_id: string;
        name: string;
        slug: string;
        active: boolean;
        sort_order: number;
        is_demo: boolean;
      }>(`SELECT * FROM vendor_categories WHERE id = $1 AND organization_id = $2`, [
        categoryId,
        actor.organizationId,
      ]);
      const prev = prevRes.rows[0];
      if (!prev) throw new Error("Category not found");
      await client.query(`UPDATE vendor_categories SET active = $1 WHERE id = $2`, [
        active,
        categoryId,
      ]);
      await this.insertAudit(
        client,
        actor,
        "update",
        "vendor_category",
        categoryId,
        { active: prev.active },
        { active },
        active ? "Activated category" : "Disabled category"
      );
      return {
        id: prev.id,
        organizationId: prev.organization_id,
        name: prev.name,
        slug: prev.slug,
        active,
        sortOrder: toNum(prev.sort_order),
        isDemo: Boolean(prev.is_demo),
      };
    });
  }

  // ---------------- VENDORS & OPENING BALANCES ----------------
  async listVendors(
    orgId: string,
    params: VendorFilterParams
  ): Promise<PaginatedResult<VendorSummary>> {
    const pool = await ensurePostgresReady();
    const client = await pool.connect();
    try {
      const page = Math.max(1, params.page ?? 1);
      const pageSize = Math.min(200, Math.max(1, params.pageSize ?? 25));

      const where: string[] = ["v.organization_id = $1"];
      const args: unknown[] = [orgId];
      let idx = 2;

      if (params.status && params.status !== "all") {
        where.push(`v.status = $${idx++}`);
        args.push(params.status);
      }
      if (params.search && params.search.trim().length > 0) {
        const q = `%${params.search.trim().toLowerCase()}%`;
        where.push(
          `(LOWER(v.name) LIKE $${idx} OR LOWER(COALESCE(v.phone, '')) LIKE $${idx} OR LOWER(COALESCE(v.company, '')) LIKE $${idx})`
        );
        args.push(q);
        idx++;
      }
      if (params.categoryId && params.categoryId !== "all" && isUuid(params.categoryId)) {
        where.push(
          `EXISTS (SELECT 1 FROM vendor_category_links vcl WHERE vcl.vendor_id = v.id AND vcl.category_id = $${idx++})`
        );
        args.push(params.categoryId);
      }
      if (params.balanceFilter && params.balanceFilter !== "all") {
        const balExpr = `COALESCE((SELECT SUM(le.debit_paisa - le.credit_paisa) FROM ledger_entries le WHERE le.vendor_id = v.id AND le.organization_id = v.organization_id), 0)`;
        if (params.balanceFilter === "payable") where.push(`${balExpr} > 0`);
        else if (params.balanceFilter === "advance") where.push(`${balExpr} < 0`);
        else if (params.balanceFilter === "settled") where.push(`${balExpr} = 0`);
      }

      const whereSql = where.join(" AND ");
      const countRes = await client.query<{ cnt: number }>(
        `SELECT COUNT(*)::int AS cnt FROM vendors v WHERE ${whereSql}`,
        args
      );
      const rowsRes = await client.query<{
        id: string;
        organization_id: string;
        name: string;
        phone: string | null;
        company: string | null;
        address: string | null;
        notes: string | null;
        status: "active" | "inactive";
        is_demo: boolean;
        created_by: string | null;
        created_at: unknown;
        updated_at: unknown;
      }>(
        `SELECT v.* FROM vendors v WHERE ${whereSql} ORDER BY v.status ASC, v.name ASC LIMIT $${idx} OFFSET $${
          idx + 1
        }`,
        [...args, pageSize, (page - 1) * pageSize]
      );

      return {
        items: await this.hydrateVendorSummaries(client, orgId, rowsRes.rows),
        total: toNum(countRes.rows[0]?.cnt),
        page,
        pageSize,
      };
    } finally {
      client.release();
    }
  }

  async findPotentialDuplicateVendors(
    orgId: string,
    name: string,
    phone?: string | null,
    excludeVendorId?: string
  ): Promise<Vendor[]> {
    const cleanName = name.trim().toLowerCase();
    const cleanPhone = (phone || "").replace(/\D/g, "");
    if (!cleanName && !cleanPhone) return [];
    const pool = await ensurePostgresReady();
    const client = await pool.connect();
    try {
      const res = await client.query<{
        id: string;
        organization_id: string;
        name: string;
        phone: string | null;
        company: string | null;
        address: string | null;
        notes: string | null;
        status: "active" | "inactive";
        is_demo: boolean;
        created_by: string | null;
        created_at: unknown;
        updated_at: unknown;
      }>(`SELECT * FROM vendors WHERE organization_id = $1`, [orgId]);

      const matches = res.rows.filter((v) => {
        if (excludeVendorId && v.id === excludeVendorId) return false;
        const vName = v.name.trim().toLowerCase();
        const vPhone = (v.phone || "").replace(/\D/g, "");
        const nameMatch =
          cleanName.length >= 3 &&
          (vName === cleanName || vName.includes(cleanName) || cleanName.includes(vName));
        const phoneMatch = cleanPhone.length >= 6 && vPhone.length >= 6 && vPhone === cleanPhone;
        return nameMatch || phoneMatch;
      });
      return this.hydrateVendorSummaries(client, orgId, matches);
    } finally {
      client.release();
    }
  }

  async getVendorSummary(orgId: string, vendorId: string): Promise<VendorSummary | null> {
    if (!isUuid(vendorId) || !isUuid(orgId)) return null;
    const pool = await ensurePostgresReady();
    const client = await pool.connect();
    try {
      const res = await client.query<{
        id: string;
        organization_id: string;
        name: string;
        phone: string | null;
        company: string | null;
        address: string | null;
        notes: string | null;
        status: "active" | "inactive";
        is_demo: boolean;
        created_by: string | null;
        created_at: unknown;
        updated_at: unknown;
      }>(`SELECT * FROM vendors WHERE id = $1 AND organization_id = $2`, [vendorId, orgId]);
      if (res.rows.length === 0) return null;
      const hydrated = await this.hydrateVendorSummaries(client, orgId, res.rows);
      return hydrated[0] ?? null;
    } finally {
      client.release();
    }
  }

  async getVendorOpeningBalance(orgId: string, vendorId: string): Promise<OpeningBalance | null> {
    if (!isUuid(vendorId) || !isUuid(orgId)) return null;
    const pool = await ensurePostgresReady();
    const res = await pool.query<{
      id: string;
      organization_id: string;
      vendor_id: string;
      amount_paisa: number;
      balance_type: BalanceType;
      effective_date: string;
      note: string | null;
      is_demo: boolean;
      entered_by: string | null;
      entered_by_name: string | null;
      created_at: unknown;
      updated_at: unknown;
    }>(
      `SELECT ob.*, p.name AS entered_by_name
       FROM opening_balances ob
       LEFT JOIN profiles p ON p.id = ob.entered_by
       WHERE ob.organization_id = $1 AND ob.vendor_id = $2`,
      [orgId, vendorId]
    );
    const row = res.rows[0];
    if (!row) return null;
    return {
      id: row.id,
      organizationId: row.organization_id,
      vendorId: row.vendor_id,
      amountPaisa: toNum(row.amount_paisa),
      balanceType: row.balance_type,
      effectiveDate: toDateStr(row.effective_date),
      note: row.note,
      isDemo: Boolean(row.is_demo),
      enteredBy: row.entered_by,
      enteredByName: row.entered_by_name,
      createdAt: toIsoString(row.created_at),
      updatedAt: toIsoString(row.updated_at),
    };
  }

  async createVendor(actor: SessionUser, input: CreateVendorInput): Promise<VendorSummary> {
    const vendorId = await this.withTx(async (client) => {
      const id = crypto.randomUUID();
      await client.query(
        `INSERT INTO vendors (id, organization_id, name, phone, company, address, notes, status, is_demo, created_by, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, FALSE, $9, NOW(), NOW())`,
        [
          id,
          actor.organizationId,
          input.name.trim(),
          input.phone?.trim() || null,
          input.company?.trim() || null,
          input.address?.trim() || null,
          input.notes?.trim() || null,
          input.status,
          actor.id,
        ]
      );
      for (const catId of input.categoryIds) {
        if (!isUuid(catId)) continue;
        await client.query(
          `INSERT INTO vendor_category_links (vendor_id, category_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`,
          [id, catId]
        );
      }

      if (input.openingBalance && input.openingBalance.amountPaisa > 0) {
        const obId = crypto.randomUUID();
        const ob = input.openingBalance;
        await client.query(
          `INSERT INTO opening_balances (id, organization_id, vendor_id, amount_paisa, balance_type, effective_date, note, is_demo, entered_by, created_at, updated_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, FALSE, $8, NOW(), NOW())`,
          [
            obId,
            actor.organizationId,
            id,
            Math.round(ob.amountPaisa),
            ob.balanceType,
            ob.effectiveDate,
            ob.note?.trim() || null,
            actor.id,
          ]
        );
        const debitPaisa = ob.balanceType === "payable" ? Math.round(ob.amountPaisa) : 0;
        const creditPaisa = ob.balanceType === "advance" ? Math.round(ob.amountPaisa) : 0;
        await client.query(
          `INSERT INTO ledger_entries (id, organization_id, vendor_id, entry_type, source_type, source_id, reference_code, debit_paisa, credit_paisa, entry_date, description, entered_by, entered_by_name, is_demo, created_at)
           VALUES ($1, $2, $3, 'opening_balance', 'opening_balance', $4, 'OPENING-BAL', $5, $6, $7, $8, $9, $10, FALSE, NOW())`,
          [
            crypto.randomUUID(),
            actor.organizationId,
            id,
            obId,
            debitPaisa,
            creditPaisa,
            ob.effectiveDate,
            ob.note?.trim() ||
              `Opening ${ob.balanceType === "payable" ? "Payable" : "Vendor Advance"} balance`,
            actor.id,
            actor.name,
          ]
        );
      }

      await this.insertAudit(client, actor, "create", "vendor", id, null, input, "Created new vendor");
      return id;
    });

    const summary = await this.getVendorSummary(actor.organizationId, vendorId);
    if (!summary) throw new Error("Failed to load created vendor");
    return summary;
  }

  async updateVendor(
    actor: SessionUser,
    vendorId: string,
    input: UpdateVendorInput
  ): Promise<VendorSummary> {
    if (!isUuid(vendorId)) throw new Error("Vendor not found");
    const before = await this.getVendorSummary(actor.organizationId, vendorId);
    if (!before) throw new Error("Vendor not found");

    await this.withTx(async (client) => {
      await client.query(
        `UPDATE vendors SET name = $1, phone = $2, company = $3, address = $4, notes = $5, status = $6, updated_at = NOW()
         WHERE id = $7 AND organization_id = $8`,
        [
          input.name.trim(),
          input.phone?.trim() || null,
          input.company?.trim() || null,
          input.address?.trim() || null,
          input.notes?.trim() || null,
          input.status,
          vendorId,
          actor.organizationId,
        ]
      );
      await client.query(`DELETE FROM vendor_category_links WHERE vendor_id = $1`, [vendorId]);
      for (const catId of input.categoryIds) {
        if (!isUuid(catId)) continue;
        await client.query(
          `INSERT INTO vendor_category_links (vendor_id, category_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`,
          [vendorId, catId]
        );
      }
      await this.insertAudit(
        client,
        actor,
        "update",
        "vendor",
        vendorId,
        {
          name: before.name,
          phone: before.phone,
          company: before.company,
          status: before.status,
          categoryIds: before.categories.map((c) => c.id),
        },
        input,
        "Updated vendor profile"
      );
    });

    const updated = await this.getVendorSummary(actor.organizationId, vendorId);
    if (!updated) throw new Error("Vendor not found after update");
    return updated;
  }

  async upsertOpeningBalance(
    actor: SessionUser,
    input: {
      vendorId: string;
      amountPaisa: number;
      balanceType: BalanceType;
      effectiveDate: string;
      note?: string | null;
      reason?: string | null;
    }
  ): Promise<OpeningBalance> {
    if (!isUuid(input.vendorId)) throw new Error("Vendor not found");
    const existing = await this.getVendorOpeningBalance(actor.organizationId, input.vendorId);

    await this.withTx(async (client) => {
      const vRes = await client.query(`SELECT id FROM vendors WHERE id = $1 AND organization_id = $2`, [
        input.vendorId,
        actor.organizationId,
      ]);
      if (vRes.rows.length === 0) throw new Error("Vendor not found");

      if (!existing) {
        const obId = crypto.randomUUID();
        await client.query(
          `INSERT INTO opening_balances (id, organization_id, vendor_id, amount_paisa, balance_type, effective_date, note, is_demo, entered_by, created_at, updated_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, FALSE, $8, NOW(), NOW())`,
          [
            obId,
            actor.organizationId,
            input.vendorId,
            Math.round(input.amountPaisa),
            input.balanceType,
            input.effectiveDate,
            input.note?.trim() || null,
            actor.id,
          ]
        );
        const debit = input.balanceType === "payable" ? Math.round(input.amountPaisa) : 0;
        const credit = input.balanceType === "advance" ? Math.round(input.amountPaisa) : 0;
        await client.query(
          `INSERT INTO ledger_entries (id, organization_id, vendor_id, entry_type, source_type, source_id, reference_code, debit_paisa, credit_paisa, entry_date, description, entered_by, entered_by_name, is_demo, created_at)
           VALUES ($1, $2, $3, 'opening_balance', 'opening_balance', $4, 'OPENING-BAL', $5, $6, $7, $8, $9, $10, FALSE, NOW())`,
          [
            crypto.randomUUID(),
            actor.organizationId,
            input.vendorId,
            obId,
            debit,
            credit,
            input.effectiveDate,
            input.note?.trim() ||
              `Opening ${input.balanceType === "payable" ? "Payable" : "Vendor Advance"} balance`,
            actor.id,
            actor.name,
          ]
        );
        await this.insertAudit(
          client,
          actor,
          "create",
          "opening_balance",
          obId,
          null,
          input,
          input.reason || "Set initial vendor opening balance"
        );
      } else {
        const oldSigned = signedOpeningBalancePaisa(existing.amountPaisa, existing.balanceType);
        const newSigned = signedOpeningBalancePaisa(Math.round(input.amountPaisa), input.balanceType);
        const delta = newSigned - oldSigned;

        await client.query(
          `UPDATE opening_balances SET amount_paisa = $1, balance_type = $2, effective_date = $3, note = $4, updated_at = NOW()
           WHERE id = $5`,
          [
            Math.round(input.amountPaisa),
            input.balanceType,
            input.effectiveDate,
            input.note?.trim() || null,
            existing.id,
          ]
        );

        if (delta !== 0) {
          await client.query(
            `INSERT INTO ledger_entries (id, organization_id, vendor_id, entry_type, source_type, source_id, reference_code, debit_paisa, credit_paisa, entry_date, description, entered_by, entered_by_name, is_demo, created_at)
             VALUES ($1, $2, $3, 'adjustment', 'opening_balance', $4, 'OPENING-ADJ', $5, $6, $7, $8, $9, $10, FALSE, NOW())`,
            [
              crypto.randomUUID(),
              actor.organizationId,
              input.vendorId,
              existing.id,
              delta > 0 ? delta : 0,
              delta < 0 ? Math.abs(delta) : 0,
              input.effectiveDate,
              `Opening balance adjustment (${input.reason?.trim() || "Manual correction"})`,
              actor.id,
              actor.name,
            ]
          );
        }
        await this.insertAudit(
          client,
          actor,
          "update",
          "opening_balance",
          existing.id,
          { amountPaisa: existing.amountPaisa, balanceType: existing.balanceType },
          { amountPaisa: Math.round(input.amountPaisa), balanceType: input.balanceType },
          input.reason || "Adjusted vendor opening balance"
        );
      }
    });

    const latest = await this.getVendorOpeningBalance(actor.organizationId, input.vendorId);
    if (!latest) throw new Error("Failed to load opening balance");
    return latest;
  }

  // ---------------- PURCHASE ORDERS ----------------
  async listPurchaseOrders(
    orgId: string,
    filterOrVendorId?: string | POFilterParams
  ): Promise<PurchaseOrder[]> {
    const pool = await ensurePostgresReady();
    const params: POFilterParams =
      typeof filterOrVendorId === "string"
        ? { vendorId: filterOrVendorId }
        : filterOrVendorId ?? {};

    const where: string[] = ["po.organization_id = $1"];
    const args: unknown[] = [orgId];
    let idx = 2;

    if (params.vendorId && params.vendorId !== "all") {
      if (!isUuid(params.vendorId)) return [];
      where.push(`po.vendor_id = $${idx++}`);
      args.push(params.vendorId);
    }
    if (params.status && params.status !== "all") {
      where.push(`po.status = $${idx++}`);
      args.push(params.status);
    }
    if (params.search && params.search.trim().length > 0) {
      const q = `%${params.search.trim().toLowerCase()}%`;
      where.push(
        `(LOWER(po.po_number) LIKE $${idx} OR LOWER(v.name) LIKE $${idx} OR LOWER(COALESCE(po.notes, '')) LIKE $${idx} OR EXISTS (SELECT 1 FROM purchase_order_items poi WHERE poi.po_id = po.id AND LOWER(poi.description) LIKE $${idx}))`
      );
      args.push(q);
      idx++;
    }

    const posRes = await pool.query<{
      id: string;
      organization_id: string;
      vendor_id: string;
      vendor_name: string;
      po_number: string;
      order_date: string;
      expected_date: string | null;
      status: PurchaseOrder["status"];
      notes: string | null;
      is_demo: boolean;
      entered_by: string | null;
      entered_by_name: string | null;
      created_at: unknown;
      updated_at: unknown;
    }>(
      `SELECT po.*, v.name AS vendor_name, p.name AS entered_by_name
       FROM purchase_orders po
       JOIN vendors v ON v.id = po.vendor_id
       LEFT JOIN profiles p ON p.id = po.entered_by
       WHERE ${where.join(" AND ")}
       ORDER BY po.order_date DESC, po.po_number DESC`,
      args
    );
    if (posRes.rows.length === 0) return [];

    const poIds = posRes.rows.map((p) => p.id);
    const itemsRes = await pool.query<{
      id: string;
      po_id: string;
      description: string;
      category_id: string | null;
      ordered_qty: string | number;
      unit: PurchaseOrderItem["unit"];
      estimated_rate_paisa: number;
      received_qty: string | number;
    }>(
      `SELECT poi.*,
              (COALESCE((SELECT SUM(pi.quantity) FROM purchase_items pi JOIN purchase_bills pb ON pb.id = pi.bill_id WHERE pi.po_item_id = poi.id AND pb.status = 'posted'), 0)
               +
               COALESCE((SELECT SUM(pri.received_qty) FROM purchase_order_receipt_items pri WHERE pri.po_item_id = poi.id), 0)) AS received_qty
       FROM purchase_order_items poi
       WHERE poi.po_id = ANY($1::uuid[])
       ORDER BY poi.id ASC`,
      [poIds]
    );
    const itemsByPo = new Map<string, PurchaseOrderItem[]>();
    for (const it of itemsRes.rows) {
      const arr = itemsByPo.get(it.po_id) ?? [];
      arr.push({
        id: it.id,
        poId: it.po_id,
        description: it.description,
        categoryId: it.category_id,
        orderedQty: toNum(it.ordered_qty),
        unit: it.unit,
        estimatedRatePaisa: toNum(it.estimated_rate_paisa),
        receivedQty: toNum(it.received_qty),
      });
      itemsByPo.set(it.po_id, arr);
    }

    return posRes.rows.map((po) => ({
      id: po.id,
      organizationId: po.organization_id,
      vendorId: po.vendor_id,
      vendorName: po.vendor_name,
      poNumber: po.po_number,
      orderDate: toDateStr(po.order_date),
      expectedDate: po.expected_date ? toDateStr(po.expected_date) : null,
      status: po.status,
      notes: po.notes,
      isDemo: Boolean(po.is_demo),
      enteredBy: po.entered_by,
      enteredByName: po.entered_by_name ?? undefined,
      createdAt: toIsoString(po.created_at),
      updatedAt: toIsoString(po.updated_at),
      items: itemsByPo.get(po.id) ?? [],
    }));
  }

  async getPurchaseOrder(orgId: string, poId: string): Promise<PurchaseOrder | null> {
    if (!isUuid(poId) || !isUuid(orgId)) return null;
    const pool = await ensurePostgresReady();
    const poRes = await pool.query<{
      id: string;
      organization_id: string;
      vendor_id: string;
      vendor_name: string;
      po_number: string;
      order_date: string;
      expected_date: string | null;
      status: PurchaseOrder["status"];
      notes: string | null;
      is_demo: boolean;
      entered_by: string | null;
      entered_by_name: string | null;
      created_at: unknown;
      updated_at: unknown;
    }>(
      `SELECT po.*, v.name AS vendor_name, p.name AS entered_by_name
       FROM purchase_orders po
       JOIN vendors v ON v.id = po.vendor_id
       LEFT JOIN profiles p ON p.id = po.entered_by
       WHERE po.id = $1 AND po.organization_id = $2`,
      [poId, orgId]
    );
    const po = poRes.rows[0];
    if (!po) return null;

    const itemsRes = await pool.query<{
      id: string;
      po_id: string;
      description: string;
      category_id: string | null;
      ordered_qty: string | number;
      unit: PurchaseOrderItem["unit"];
      estimated_rate_paisa: number;
      received_qty: string | number;
    }>(
      `SELECT poi.*,
              (COALESCE((SELECT SUM(pi.quantity) FROM purchase_items pi JOIN purchase_bills pb ON pb.id = pi.bill_id WHERE pi.po_item_id = poi.id AND pb.status = 'posted'), 0)
               +
               COALESCE((SELECT SUM(pri.received_qty) FROM purchase_order_receipt_items pri WHERE pri.po_item_id = poi.id), 0)) AS received_qty
       FROM purchase_order_items poi
       WHERE poi.po_id = $1 ORDER BY poi.id ASC`,
      [poId]
    );

    return {
      id: po.id,
      organizationId: po.organization_id,
      vendorId: po.vendor_id,
      vendorName: po.vendor_name,
      poNumber: po.po_number,
      orderDate: toDateStr(po.order_date),
      expectedDate: po.expected_date ? toDateStr(po.expected_date) : null,
      status: po.status,
      notes: po.notes,
      isDemo: Boolean(po.is_demo),
      enteredBy: po.entered_by,
      enteredByName: po.entered_by_name ?? undefined,
      createdAt: toIsoString(po.created_at),
      updatedAt: toIsoString(po.updated_at),
      items: itemsRes.rows.map((it) => ({
        id: it.id,
        poId: it.po_id,
        description: it.description,
        categoryId: it.category_id,
        orderedQty: toNum(it.ordered_qty),
        unit: it.unit,
        estimatedRatePaisa: toNum(it.estimated_rate_paisa),
        receivedQty: toNum(it.received_qty),
      })),
    };
  }

  async getPurchaseOrderDetail(orgId: string, poId: string): Promise<PurchaseOrderDetail | null> {
    const po = await this.getPurchaseOrder(orgId, poId);
    if (!po) return null;
    const pool = await ensurePostgresReady();

    const receiptRes = await pool.query<{
      id: string;
      organization_id: string;
      po_id: string;
      receipt_number: string;
      received_date: string;
      reference: string | null;
      notes: string | null;
      over_receipt_approved: boolean;
      over_receipt_reason: string | null;
      entered_by: string | null;
      entered_by_name: string;
      created_at: unknown;
    }>(
      `SELECT * FROM purchase_order_receipts WHERE po_id = $1 AND organization_id = $2 ORDER BY received_date DESC, created_at DESC`,
      [poId, orgId]
    );

    const recIds = receiptRes.rows.map((r) => r.id);
    const recItemsByRec = new Map<string, PurchaseOrderReceiptItem[]>();
    if (recIds.length > 0) {
      const rItems = await pool.query<{
        id: string;
        receipt_id: string;
        po_item_id: string;
        received_qty: string | number;
        description: string;
        unit: PurchaseOrderItem["unit"];
      }>(
        `SELECT pri.id, pri.receipt_id, pri.po_item_id, pri.received_qty, poi.description, poi.unit
         FROM purchase_order_receipt_items pri
         JOIN purchase_order_items poi ON poi.id = pri.po_item_id
         WHERE pri.receipt_id = ANY($1::uuid[])`,
        [recIds]
      );
      for (const it of rItems.rows) {
        const arr = recItemsByRec.get(it.receipt_id) ?? [];
        arr.push({
          id: it.id,
          receiptId: it.receipt_id,
          poItemId: it.po_item_id,
          description: it.description,
          unit: it.unit,
          receivedQty: toNum(it.received_qty),
        });
        recItemsByRec.set(it.receipt_id, arr);
      }
    }

    const receipts: PurchaseOrderReceipt[] = receiptRes.rows.map((r) => ({
      id: r.id,
      organizationId: r.organization_id,
      poId: r.po_id,
      receiptNumber: r.receipt_number,
      receivedDate: toDateStr(r.received_date),
      reference: r.reference,
      notes: r.notes,
      overReceiptApproved: Boolean(r.over_receipt_approved),
      overReceiptReason: r.over_receipt_reason,
      enteredBy: r.entered_by,
      enteredByName: r.entered_by_name,
      createdAt: toIsoString(r.created_at),
      items: recItemsByRec.get(r.id) ?? [],
    }));

    const itemIds = (po.items ?? []).map((i) => i.id);
    let billDeliveries: PurchaseOrderDetail["billDeliveries"] = [];
    if (itemIds.length > 0) {
      const bRows = await pool.query<{
        bill_id: string;
        internal_ref: string;
        vendor_bill_number: string | null;
        bill_date: string;
        received_date: string | null;
        po_item_id: string;
        description: string;
        unit: PurchaseOrderItem["unit"];
        quantity: string | number;
        entered_by_name: string | null;
      }>(
        `SELECT pb.id AS bill_id, pb.internal_ref, pb.vendor_bill_number, pb.bill_date, pb.received_date,
                pi.po_item_id, pi.description, pi.unit, pi.quantity, COALESCE(p.name, 'System') AS entered_by_name
         FROM purchase_items pi
         JOIN purchase_bills pb ON pb.id = pi.bill_id
         LEFT JOIN profiles p ON p.id = pb.entered_by
         WHERE pb.organization_id = $1 AND pb.status = 'posted' AND pi.po_item_id = ANY($2::uuid[])
         ORDER BY pb.bill_date DESC, pb.created_at DESC`,
        [orgId, itemIds]
      );
      billDeliveries = bRows.rows.map((b) => ({
        billId: b.bill_id,
        internalRef: b.internal_ref,
        vendorBillNumber: b.vendor_bill_number,
        billDate: toDateStr(b.bill_date),
        receivedDate: b.received_date ? toDateStr(b.received_date) : null,
        poItemId: b.po_item_id,
        description: b.description,
        unit: b.unit,
        quantity: toNum(b.quantity),
        enteredByName: b.entered_by_name || "System",
      }));
    }

    return {
      ...po,
      items: po.items ?? [],
      receipts,
      billDeliveries,
    };
  }

  async createPurchaseOrder(actor: SessionUser, input: CreatePOInput): Promise<PurchaseOrder> {
    if (!isUuid(input.vendorId)) throw new Error("Vendor not found");
    const poId = await this.withTx(async (client) => {
      const vRes = await client.query(`SELECT id FROM vendors WHERE id = $1 AND organization_id = $2`, [
        input.vendorId,
        actor.organizationId,
      ]);
      if (vRes.rows.length === 0) throw new Error("Vendor not found");

      const id = crypto.randomUUID();
      const poNumber =
        input.poNumber?.trim() ||
        (await this.generateSequenceRef(client, actor.organizationId, "purchase_orders", "po_number", "PO"));

      await client.query(
        `INSERT INTO purchase_orders (id, organization_id, vendor_id, po_number, order_date, expected_date, status, notes, is_demo, entered_by, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, 'open', $7, FALSE, $8, NOW(), NOW())`,
        [
          id,
          actor.organizationId,
          input.vendorId,
          poNumber,
          input.orderDate,
          input.expectedDate || null,
          input.notes?.trim() || null,
          actor.id,
        ]
      );

      for (const it of input.items) {
        await client.query(
          `INSERT INTO purchase_order_items (id, po_id, description, category_id, ordered_qty, unit, estimated_rate_paisa)
           VALUES ($1, $2, $3, $4, $5, $6, $7)`,
          [
            crypto.randomUUID(),
            id,
            it.description.trim(),
            it.categoryId && isUuid(it.categoryId) ? it.categoryId : null,
            it.orderedQty,
            it.unit,
            Math.round(it.estimatedRatePaisa),
          ]
        );
      }

      await this.insertAudit(client, actor, "create", "purchase_order", id, null, { poNumber, ...input }, "Created PO");
      return id;
    });

    const po = await this.getPurchaseOrder(actor.organizationId, poId);
    if (!po) throw new Error("Failed to load created PO");
    return po;
  }

  async updatePurchaseOrder(
    actor: SessionUser,
    poId: string,
    input: UpdatePOInput
  ): Promise<PurchaseOrderDetail> {
    if (!isUuid(poId)) throw new Error("Purchase Order not found");
    await this.withTx(async (client) => {
      const poRes = await client.query<{
        id: string;
        po_number: string;
        order_date: string;
        expected_date: string | null;
        status: PurchaseOrder["status"];
        notes: string | null;
      }>(`SELECT * FROM purchase_orders WHERE id = $1 AND organization_id = $2`, [
        poId,
        actor.organizationId,
      ]);
      const existing = poRes.rows[0];
      if (!existing) throw new Error("Purchase Order not found");
      if (existing.status === "cancelled") {
        throw new Error("Cancelled Purchase Orders cannot be edited");
      }

      const oldItemsRes = await client.query<{
        id: string;
        description: string;
        category_id: string | null;
        ordered_qty: string | number;
        received_qty: string | number;
        unit: PurchaseOrderItem["unit"];
        estimated_rate_paisa: number;
      }>(
        `SELECT poi.*,
                (COALESCE((SELECT SUM(pi.quantity) FROM purchase_items pi JOIN purchase_bills pb ON pb.id = pi.bill_id WHERE pi.po_item_id = poi.id AND pb.status = 'posted'), 0)
                 +
                 COALESCE((SELECT SUM(pri.received_qty) FROM purchase_order_receipt_items pri WHERE pri.po_item_id = poi.id), 0)) AS received_qty
         FROM purchase_order_items poi WHERE poi.po_id = $1`,
        [poId]
      );
      const oldItemMap = new Map(oldItemsRes.rows.map((x) => [x.id, x]));
      const incomingIds = new Set(input.items.map((x) => x.id).filter(Boolean) as string[]);

      for (const old of oldItemsRes.rows) {
        const recQty = toNum(old.received_qty);
        if (!incomingIds.has(old.id) && recQty > 0) {
          throw new Error(`Cannot remove "${old.description}" because ${recQty} ${old.unit} has already been received.`);
        }
      }

      for (const it of input.items) {
        if (it.id) {
          const old = oldItemMap.get(it.id);
          const recQty = toNum(old?.received_qty);
          if (old && it.orderedQty < recQty) {
            throw new Error(
              `Ordered quantity for "${it.description}" cannot be less than already received (${recQty} ${old.unit}).`
            );
          }
        }
      }

      await client.query(
        `UPDATE purchase_orders SET order_date = $1, expected_date = $2, notes = $3, updated_at = NOW()
         WHERE id = $4 AND organization_id = $5`,
        [input.orderDate, input.expectedDate || null, input.notes?.trim() || null, poId, actor.organizationId]
      );

      for (const old of oldItemsRes.rows) {
        if (!incomingIds.has(old.id)) {
          await client.query(`DELETE FROM purchase_order_items WHERE id = $1`, [old.id]);
        }
      }

      for (const it of input.items) {
        const catId = it.categoryId && isUuid(it.categoryId) ? it.categoryId : null;
        if (it.id && oldItemMap.has(it.id)) {
          await client.query(
            `UPDATE purchase_order_items SET description = $1, category_id = $2, ordered_qty = $3, unit = $4, estimated_rate_paisa = $5
             WHERE id = $6 AND po_id = $7`,
            [it.description.trim(), catId, it.orderedQty, it.unit, Math.round(it.estimatedRatePaisa), it.id, poId]
          );
        } else {
          await client.query(
            `INSERT INTO purchase_order_items (id, po_id, description, category_id, ordered_qty, unit, estimated_rate_paisa)
             VALUES ($1, $2, $3, $4, $5, $6, $7)`,
            [crypto.randomUUID(), poId, it.description.trim(), catId, it.orderedQty, it.unit, Math.round(it.estimatedRatePaisa)]
          );
        }
      }

      await this.recalculatePoStatus(client, poId);
      await this.insertAudit(
        client,
        actor,
        "update",
        "purchase_order",
        poId,
        { orderDate: toDateStr(existing.order_date), expectedDate: existing.expected_date ? toDateStr(existing.expected_date) : null, notes: existing.notes },
        { orderDate: input.orderDate, expectedDate: input.expectedDate || null, notes: input.notes || null, itemsCount: input.items.length },
        input.reason.trim()
      );
    });

    const detail = await this.getPurchaseOrderDetail(actor.organizationId, poId);
    if (!detail) throw new Error("Failed to load updated PO");
    return detail;
  }

  async receivePurchaseOrderGoods(
    actor: SessionUser,
    poId: string,
    input: ReceivePOInput
  ): Promise<{ purchaseOrder: PurchaseOrderDetail; receipt: PurchaseOrderReceipt }> {
    if (!isUuid(poId)) throw new Error("Purchase Order not found");
    const receiptId = await this.withTx(async (client) => {
      const poRes = await client.query<{
        id: string;
        po_number: string;
        status: PurchaseOrder["status"];
      }>(`SELECT id, po_number, status FROM purchase_orders WHERE id = $1 AND organization_id = $2`, [
        poId,
        actor.organizationId,
      ]);
      const po = poRes.rows[0];
      if (!po) throw new Error("Purchase Order not found");
      if (po.status === "cancelled") {
        throw new Error("Cannot receive goods against a cancelled Purchase Order");
      }

      const poItemsRes = await client.query<{
        id: string;
        description: string;
        ordered_qty: string | number;
        unit: PurchaseOrderItem["unit"];
        received_qty: string | number;
      }>(
        `SELECT poi.id, poi.description, poi.ordered_qty, poi.unit,
                (COALESCE((SELECT SUM(pi.quantity) FROM purchase_items pi JOIN purchase_bills pb ON pb.id = pi.bill_id WHERE pi.po_item_id = poi.id AND pb.status = 'posted'), 0)
                 +
                 COALESCE((SELECT SUM(pri.received_qty) FROM purchase_order_receipt_items pri WHERE pri.po_item_id = poi.id), 0)) AS received_qty
         FROM purchase_order_items poi WHERE poi.po_id = $1`,
        [poId]
      );
      const itemMap = new Map(poItemsRes.rows.map((x) => [x.id, x]));

      const qtyByItem = new Map<string, number>();
      for (const entry of input.items) {
        if (!Number.isFinite(entry.receivedQty) || entry.receivedQty <= 0) {
          throw new Error("Received quantity must be greater than zero");
        }
        qtyByItem.set(entry.poItemId, (qtyByItem.get(entry.poItemId) ?? 0) + entry.receivedQty);
      }
      if (qtyByItem.size === 0) {
        throw new Error("Enter a positive received quantity for at least one item");
      }

      let hasOverReceipt = false;
      for (const [poItemId, qty] of qtyByItem.entries()) {
        const target = itemMap.get(poItemId);
        if (!target) throw new Error("Referenced PO line item does not belong to this Purchase Order");
        const remaining = Math.max(0, toNum(target.ordered_qty) - toNum(target.received_qty));
        if (qty > remaining + 1e-6) {
          hasOverReceipt = true;
          if (!input.overReceiptApproved) {
            throw new Error(
              `Cannot receive ${qty} ${target.unit} of "${target.description}" — only ${remaining} ${target.unit} remaining. Admin over-receipt approval is required.`
            );
          }
        }
      }

      if (hasOverReceipt) {
        assertAdmin(actor);
        if (!input.overReceiptReason || input.overReceiptReason.trim().length < 5) {
          throw new Error("Provide a clear reason (min 5 characters) for approving an over-receipt");
        }
      }

      const id = crypto.randomUUID();
      const receiptNumber = await this.generateSequenceRef(
        client,
        actor.organizationId,
        "purchase_order_receipts",
        "receipt_number",
        "GRN"
      );

      await client.query(
        `INSERT INTO purchase_order_receipts (id, organization_id, po_id, receipt_number, received_date, reference, notes, over_receipt_approved, over_receipt_reason, entered_by, entered_by_name, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, NOW())`,
        [
          id,
          actor.organizationId,
          poId,
          receiptNumber,
          input.receivedDate,
          input.reference?.trim() || null,
          input.notes?.trim() || null,
          hasOverReceipt && Boolean(input.overReceiptApproved),
          hasOverReceipt ? input.overReceiptReason?.trim() || null : null,
          actor.id,
          actor.name,
        ]
      );

      for (const [poItemId, qty] of qtyByItem.entries()) {
        await client.query(
          `INSERT INTO purchase_order_receipt_items (id, receipt_id, po_item_id, received_qty) VALUES ($1, $2, $3, $4)`,
          [crypto.randomUUID(), id, poItemId, qty]
        );
      }

      await this.recalculatePoStatus(client, poId);
      await this.insertAudit(
        client,
        actor,
        "receive_goods",
        "purchase_order",
        poId,
        { previousStatus: po.status },
        {
          receiptNumber,
          receivedDate: input.receivedDate,
          reference: input.reference || null,
          overReceiptApproved: hasOverReceipt && Boolean(input.overReceiptApproved),
          items: Array.from(qtyByItem.entries()).map(([poItemId, receivedQty]) => ({ poItemId, receivedQty })),
        },
        hasOverReceipt ? `Over-receipt approved: ${input.overReceiptReason?.trim()}` : `Recorded goods receipt ${receiptNumber}`
      );
      return id;
    });

    const purchaseOrder = await this.getPurchaseOrderDetail(actor.organizationId, poId);
    if (!purchaseOrder) throw new Error("Failed to load PO after receiving");
    const receipt = purchaseOrder.receipts.find((r) => r.id === receiptId);
    if (!receipt) throw new Error("Failed to load created receipt");
    return { purchaseOrder, receipt };
  }

  async cancelPurchaseOrder(
    actor: SessionUser,
    poId: string,
    reason: string
  ): Promise<PurchaseOrderDetail> {
    if (!isUuid(poId)) throw new Error("Purchase Order not found");
    await this.withTx(async (client) => {
      const poRes = await client.query<{ status: PurchaseOrder["status"]; po_number: string }>(
        `SELECT status, po_number FROM purchase_orders WHERE id = $1 AND organization_id = $2`,
        [poId, actor.organizationId]
      );
      const po = poRes.rows[0];
      if (!po) throw new Error("Purchase Order not found");
      if (po.status === "cancelled") throw new Error("Purchase Order is already cancelled");
      if (po.status === "fulfilled") throw new Error("Fulfilled Purchase Orders cannot be cancelled");
      if (po.status === "partial") assertAdmin(actor);

      await client.query(`UPDATE purchase_orders SET status = 'cancelled', updated_at = NOW() WHERE id = $1`, [poId]);
      await this.insertAudit(
        client,
        actor,
        "cancel",
        "purchase_order",
        poId,
        { status: po.status },
        { status: "cancelled" },
        reason.trim()
      );
    });
    const detail = await this.getPurchaseOrderDetail(actor.organizationId, poId);
    if (!detail) throw new Error("PO not found after cancellation");
    return detail;
  }

  // ---------------- PURCHASE BILLS ----------------
  private async hydrateBills(
    client: PoolClient,
    orgId: string,
    rows: Array<{
      id: string;
      organization_id: string;
      vendor_id: string;
      vendor_name: string;
      vendor_bill_number: string | null;
      internal_ref: string;
      bill_date: string;
      received_date: string | null;
      total_paisa: number;
      mode: PurchaseBill["mode"];
      primary_category_id: string | null;
      po_id: string | null;
      po_number: string | null;
      status: PurchaseBill["status"];
      notes: string | null;
      attachment_id: string | null;
      attachment_file_name: string | null;
      void_reason: string | null;
      voided_at: unknown;
      voided_by: string | null;
      is_demo: boolean;
      entered_by: string | null;
      entered_by_name: string | null;
      created_at: unknown;
      allocated_paisa: number;
    }>,
    includeItems: boolean
  ): Promise<PurchaseBill[]> {
    if (rows.length === 0) return [];
    const catMap = await this.getCategoriesMap(client, orgId);
    const itemsByBill = new Map<string, PurchaseItem[]>();
    if (includeItems) {
      const billIds = rows.map((r) => r.id);
      const itemsRes = await client.query<{
        id: string;
        bill_id: string;
        description: string;
        category_id: string;
        quantity: string | number;
        unit: PurchaseItem["unit"];
        rate_paisa: number;
        line_total_paisa: number;
        po_item_id: string | null;
      }>(`SELECT * FROM purchase_items WHERE bill_id = ANY($1::uuid[]) ORDER BY id ASC`, [billIds]);
      for (const it of itemsRes.rows) {
        const arr = itemsByBill.get(it.bill_id) ?? [];
        arr.push({
          id: it.id,
          billId: it.bill_id,
          description: it.description,
          categoryId: it.category_id,
          categoryName: catMap.get(it.category_id)?.name,
          quantity: toNum(it.quantity),
          unit: it.unit,
          ratePaisa: toNum(it.rate_paisa),
          lineTotalPaisa: toNum(it.line_total_paisa),
          poItemId: it.po_item_id,
        });
        itemsByBill.set(it.bill_id, arr);
      }
    }

    return rows.map((r) => {
      const totalPaisa = toNum(r.total_paisa);
      const allocatedPaisa = r.status === "voided" ? 0 : toNum(r.allocated_paisa);
      return {
        id: r.id,
        organizationId: r.organization_id,
        vendorId: r.vendor_id,
        vendorName: r.vendor_name,
        vendorBillNumber: r.vendor_bill_number,
        internalRef: r.internal_ref,
        billDate: toDateStr(r.bill_date),
        receivedDate: r.received_date ? toDateStr(r.received_date) : null,
        totalPaisa,
        allocatedPaisa,
        remainingPaisa: r.status === "voided" ? 0 : Math.max(0, totalPaisa - allocatedPaisa),
        mode: r.mode,
        primaryCategoryId: r.primary_category_id,
        primaryCategoryName: r.primary_category_id ? catMap.get(r.primary_category_id)?.name : undefined,
        poId: r.po_id,
        poNumber: r.po_number,
        status: r.status,
        notes: r.notes,
        attachmentId: r.attachment_id,
        attachmentFileName: r.attachment_file_name,
        voidReason: r.void_reason,
        voidedAt: r.voided_at ? toIsoString(r.voided_at) : null,
        voidedBy: r.voided_by,
        isDemo: Boolean(r.is_demo),
        enteredBy: r.entered_by,
        enteredByName: r.entered_by_name ?? undefined,
        createdAt: toIsoString(r.created_at),
        items: includeItems ? itemsByBill.get(r.id) ?? [] : undefined,
      };
    });
  }

  async listBills(orgId: string, params: BillFilterParams): Promise<PaginatedResult<PurchaseBill>> {
    const pool = await ensurePostgresReady();
    const client = await pool.connect();
    try {
      const page = Math.max(1, params.page ?? 1);
      const pageSize = Math.min(200, Math.max(1, params.pageSize ?? 25));

      const where: string[] = ["b.organization_id = $1"];
      const args: unknown[] = [orgId];
      let idx = 2;

      if (params.vendorId && params.vendorId !== "all") {
        if (!isUuid(params.vendorId)) return { items: [], total: 0, page, pageSize };
        where.push(`b.vendor_id = $${idx++}`);
        args.push(params.vendorId);
      }
      if (params.status && params.status !== "all") {
        where.push(`b.status = $${idx++}`);
        args.push(params.status);
      }
      if (params.dateFrom) {
        where.push(`b.bill_date >= $${idx++}`);
        args.push(params.dateFrom);
      }
      if (params.dateTo) {
        where.push(`b.bill_date <= $${idx++}`);
        args.push(params.dateTo);
      }
      if (params.categoryId && params.categoryId !== "all" && isUuid(params.categoryId)) {
        where.push(
          `(b.primary_category_id = $${idx} OR EXISTS (SELECT 1 FROM purchase_items pi WHERE pi.bill_id = b.id AND pi.category_id = $${idx}))`
        );
        args.push(params.categoryId);
        idx++;
      }
      if (params.search && params.search.trim().length > 0) {
        const q = `%${params.search.trim().toLowerCase()}%`;
        where.push(
          `(LOWER(b.internal_ref) LIKE $${idx} OR LOWER(COALESCE(b.vendor_bill_number, '')) LIKE $${idx} OR LOWER(v.name) LIKE $${idx} OR LOWER(COALESCE(b.notes, '')) LIKE $${idx})`
        );
        args.push(q);
        idx++;
      }

      const allocatedSub = `COALESCE((SELECT SUM(pa.allocated_paisa) FROM payment_allocations pa WHERE pa.purchase_bill_id = b.id AND pa.status = 'active'), 0)`;
      if (params.paymentStatus === "unpaid") {
        where.push(`b.status = 'posted' AND ${allocatedSub} = 0`);
      } else if (params.paymentStatus === "partial") {
        where.push(`b.status = 'posted' AND ${allocatedSub} > 0 AND ${allocatedSub} < b.total_paisa`);
      } else if (params.paymentStatus === "paid") {
        where.push(`b.status = 'posted' AND ${allocatedSub} >= b.total_paisa`);
      }

      const whereSql = where.join(" AND ");
      const countRes = await client.query<{ cnt: number }>(
        `SELECT COUNT(*)::int AS cnt FROM purchase_bills b JOIN vendors v ON v.id = b.vendor_id WHERE ${whereSql}`,
        args
      );

      const rowsRes = await client.query(
        `SELECT b.*, v.name AS vendor_name, po.po_number, att.file_name AS attachment_file_name,
                p.name AS entered_by_name, ${allocatedSub} AS allocated_paisa
         FROM purchase_bills b
         JOIN vendors v ON v.id = b.vendor_id
         LEFT JOIN purchase_orders po ON po.id = b.po_id
         LEFT JOIN attachments att ON att.id = b.attachment_id
         LEFT JOIN profiles p ON p.id = b.entered_by
         WHERE ${whereSql}
         ORDER BY b.bill_date DESC, b.created_at DESC
         LIMIT $${idx} OFFSET $${idx + 1}`,
        [...args, pageSize, (page - 1) * pageSize]
      );

      return {
        items: await this.hydrateBills(client, orgId, rowsRes.rows, false),
        total: toNum(countRes.rows[0]?.cnt),
        page,
        pageSize,
      };
    } finally {
      client.release();
    }
  }

  async getBill(orgId: string, billId: string): Promise<PurchaseBill | null> {
    if (!isUuid(billId) || !isUuid(orgId)) return null;
    const pool = await ensurePostgresReady();
    const client = await pool.connect();
    try {
      const res = await client.query(
        `SELECT b.*, v.name AS vendor_name, po.po_number, att.file_name AS attachment_file_name,
                p.name AS entered_by_name,
                COALESCE((SELECT SUM(pa.allocated_paisa) FROM payment_allocations pa WHERE pa.purchase_bill_id = b.id AND pa.status = 'active'), 0) AS allocated_paisa
         FROM purchase_bills b
         JOIN vendors v ON v.id = b.vendor_id
         LEFT JOIN purchase_orders po ON po.id = b.po_id
         LEFT JOIN attachments att ON att.id = b.attachment_id
         LEFT JOIN profiles p ON p.id = b.entered_by
         WHERE b.id = $1 AND b.organization_id = $2`,
        [billId, orgId]
      );
      if (res.rows.length === 0) return null;
      return (await this.hydrateBills(client, orgId, res.rows, true))[0] ?? null;
    } finally {
      client.release();
    }
  }

  async getUnpaidBillsForVendor(orgId: string, vendorId: string): Promise<PurchaseBill[]> {
    if (!isUuid(vendorId) || !isUuid(orgId)) return [];
    const pool = await ensurePostgresReady();
    const client = await pool.connect();
    try {
      const res = await client.query(
        `SELECT b.*, v.name AS vendor_name, po.po_number, att.file_name AS attachment_file_name,
                p.name AS entered_by_name,
                COALESCE((SELECT SUM(pa.allocated_paisa) FROM payment_allocations pa WHERE pa.purchase_bill_id = b.id AND pa.status = 'active'), 0) AS allocated_paisa
         FROM purchase_bills b
         JOIN vendors v ON v.id = b.vendor_id
         LEFT JOIN purchase_orders po ON po.id = b.po_id
         LEFT JOIN attachments att ON att.id = b.attachment_id
         LEFT JOIN profiles p ON p.id = b.entered_by
         WHERE b.organization_id = $1 AND b.vendor_id = $2 AND b.status = 'posted'
           AND COALESCE((SELECT SUM(pa.allocated_paisa) FROM payment_allocations pa WHERE pa.purchase_bill_id = b.id AND pa.status = 'active'), 0) < b.total_paisa
         ORDER BY b.bill_date ASC, b.created_at ASC`,
        [orgId, vendorId]
      );
      return this.hydrateBills(client, orgId, res.rows, false);
    } finally {
      client.release();
    }
  }

  async createPurchaseBill(actor: SessionUser, input: CreateBillInput): Promise<PurchaseBill> {
    if (!isUuid(input.vendorId)) throw new Error("Selected vendor not found");
    const billId = await this.withTx(async (client) => {
      const vRes = await client.query<{ id: string; name: string }>(
        `SELECT id, name FROM vendors WHERE id = $1 AND organization_id = $2`,
        [input.vendorId, actor.organizationId]
      );
      const vendor = vRes.rows[0];
      if (!vendor) throw new Error("Selected vendor not found");

      let totalPaisa = 0;
      const preparedItems: Array<{
        id: string;
        description: string;
        categoryId: string;
        quantity: number;
        unit: PurchaseItem["unit"];
        ratePaisa: number;
        lineTotalPaisa: number;
        poItemId: string | null;
      }> = [];

      if (input.mode === "simple") {
        totalPaisa = Math.round(input.totalPaisa ?? 0);
        if (totalPaisa <= 0) throw new Error("Bill amount must be greater than zero");
      } else {
        const items = input.items ?? [];
        if (items.length === 0) throw new Error("Itemized bill requires at least one item row");
        for (const it of items) {
          const lineTotalPaisa = calculateItemLineTotalPaisa(it.quantity, it.ratePaisa);
          preparedItems.push({
            id: crypto.randomUUID(),
            description: it.description.trim(),
            categoryId: it.categoryId,
            quantity: it.quantity,
            unit: it.unit,
            ratePaisa: Math.round(it.ratePaisa),
            lineTotalPaisa,
            poItemId: it.poItemId && isUuid(it.poItemId) ? it.poItemId : null,
          });
        }
        totalPaisa = calculateBillTotalPaisa(preparedItems);
        if (totalPaisa <= 0) throw new Error("Itemized bill total must be greater than zero");
      }

      const id = crypto.randomUUID();
      const internalRef = await this.generateSequenceRef(
        client,
        actor.organizationId,
        "purchase_bills",
        "internal_ref",
        "BILL"
      );
      const primaryCategoryId =
        input.primaryCategoryId && isUuid(input.primaryCategoryId)
          ? input.primaryCategoryId
          : preparedItems[0]?.categoryId || null;
      const poId = input.poId && isUuid(input.poId) ? input.poId : null;
      const attId = input.attachmentId && isUuid(input.attachmentId) ? input.attachmentId : null;

      await client.query(
        `INSERT INTO purchase_bills (id, organization_id, vendor_id, vendor_bill_number, internal_ref, bill_date, received_date, total_paisa, mode, primary_category_id, po_id, status, notes, attachment_id, is_demo, entered_by, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, 'posted', $12, $13, FALSE, $14, NOW())`,
        [
          id,
          actor.organizationId,
          input.vendorId,
          input.vendorBillNumber?.trim() || null,
          internalRef,
          input.billDate,
          input.receivedDate || null,
          totalPaisa,
          input.mode,
          primaryCategoryId,
          poId,
          input.notes?.trim() || null,
          attId,
          actor.id,
        ]
      );

      for (const it of preparedItems) {
        await client.query(
          `INSERT INTO purchase_items (id, bill_id, description, category_id, quantity, unit, rate_paisa, line_total_paisa, po_item_id)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
          [it.id, id, it.description, it.categoryId, it.quantity, it.unit, it.ratePaisa, it.lineTotalPaisa, it.poItemId]
        );
      }

      if (attId) {
        await client.query(
          `UPDATE attachments SET entity_type = 'purchase_bill', entity_id = $1 WHERE id = $2 AND organization_id = $3`,
          [id, attId, actor.organizationId]
        );
      }

      if (poId) {
        await this.recalculatePoStatus(client, poId);
      }

      const desc =
        input.mode === "itemized"
          ? `Purchase Bill ${internalRef}${
              input.vendorBillNumber ? ` (Vendor #${input.vendorBillNumber.trim()})` : ""
            } — ${preparedItems.map((i) => `${i.description} x ${i.quantity} ${i.unit}`).join("; ")}`
          : `Purchase Bill ${internalRef}${
              input.vendorBillNumber ? ` (Vendor #${input.vendorBillNumber.trim()})` : ""
            }${input.notes ? ` — ${input.notes.trim()}` : ""}`;

      await client.query(
        `INSERT INTO ledger_entries (id, organization_id, vendor_id, entry_type, source_type, source_id, reference_code, debit_paisa, credit_paisa, entry_date, description, entered_by, entered_by_name, is_demo, created_at)
         VALUES ($1, $2, $3, 'purchase_bill', 'purchase_bill', $4, $5, $6, 0, $7, $8, $9, $10, FALSE, NOW())`,
        [
          crypto.randomUUID(),
          actor.organizationId,
          input.vendorId,
          id,
          internalRef,
          totalPaisa,
          input.billDate,
          desc,
          actor.id,
          actor.name,
        ]
      );

      await this.insertAudit(
        client,
        actor,
        "create",
        "purchase_bill",
        id,
        null,
        {
          internalRef,
          vendorId: input.vendorId,
          totalPaisa,
          mode: input.mode,
          itemsCount: preparedItems.length,
        },
        "Recorded purchase bill"
      );
      return id;
    });

    const bill = await this.getBill(actor.organizationId, billId);
    if (!bill) throw new Error("Failed to load created purchase bill");
    return bill;
  }

  async updatePurchaseBill(
    actor: SessionUser,
    billId: string,
    input: UpdateBillInput
  ): Promise<PurchaseBill> {
    if (!isUuid(billId)) throw new Error("Purchase bill not found");
    await this.withTx(async (client) => {
      const existingRes = await client.query<{
        id: string;
        vendor_id: string;
        internal_ref: string;
        total_paisa: number;
        status: "posted" | "voided";
        mode: "simple" | "itemized";
        bill_date: string;
        po_id: string | null;
        vendor_bill_number: string | null;
      }>(`SELECT * FROM purchase_bills WHERE id = $1 AND organization_id = $2`, [
        billId,
        actor.organizationId,
      ]);
      const existing = existingRes.rows[0];
      if (!existing) throw new Error("Purchase bill not found");
      if (existing.status === "voided") throw new Error("Voided bills cannot be edited");

      const oldItemsRes = await client.query(`SELECT * FROM purchase_items WHERE bill_id = $1`, [billId]);

      let newTotalPaisa = 0;
      const preparedItems: Array<{
        id: string;
        description: string;
        categoryId: string;
        quantity: number;
        unit: PurchaseItem["unit"];
        ratePaisa: number;
        lineTotalPaisa: number;
        poItemId: string | null;
      }> = [];

      if (input.mode === "simple") {
        newTotalPaisa = Math.round(input.totalPaisa ?? 0);
        if (newTotalPaisa <= 0) throw new Error("Bill amount must be greater than zero");
      } else {
        const items = input.items ?? [];
        if (items.length === 0) throw new Error("Itemized bill requires at least one item row");
        for (const it of items) {
          const lineTotalPaisa = calculateItemLineTotalPaisa(it.quantity, it.ratePaisa);
          preparedItems.push({
            id: crypto.randomUUID(),
            description: it.description.trim(),
            categoryId: it.categoryId,
            quantity: it.quantity,
            unit: it.unit,
            ratePaisa: Math.round(it.ratePaisa),
            lineTotalPaisa,
            poItemId: it.poItemId && isUuid(it.poItemId) ? it.poItemId : null,
          });
        }
        newTotalPaisa = calculateBillTotalPaisa(preparedItems);
        if (newTotalPaisa <= 0) throw new Error("Itemized bill total must be greater than zero");
      }

      const activeAllocsRes = await client.query<{ amt: number }>(
        `SELECT COALESCE(SUM(allocated_paisa), 0) AS amt FROM payment_allocations WHERE purchase_bill_id = $1 AND status = 'active'`,
        [billId]
      );
      const allocatedAmt = toNum(activeAllocsRes.rows[0]?.amt);
      if (newTotalPaisa < allocatedAmt) {
        throw new Error(
          `Cannot reduce bill total below already allocated payments (${(allocatedAmt / 100).toFixed(2)} PKR). Void or adjust allocations first.`
        );
      }

      const primaryCategoryId =
        input.primaryCategoryId && isUuid(input.primaryCategoryId)
          ? input.primaryCategoryId
          : preparedItems[0]?.categoryId || null;
      const poId = input.poId && isUuid(input.poId) ? input.poId : null;
      const attId = input.attachmentId && isUuid(input.attachmentId) ? input.attachmentId : null;

      await client.query(
        `UPDATE purchase_bills
         SET vendor_bill_number = $1, bill_date = $2, received_date = $3, total_paisa = $4, mode = $5, primary_category_id = $6, po_id = $7, notes = $8, attachment_id = $9
         WHERE id = $10 AND organization_id = $11`,
        [
          input.vendorBillNumber?.trim() || null,
          input.billDate,
          input.receivedDate || null,
          newTotalPaisa,
          input.mode,
          primaryCategoryId,
          poId,
          input.notes?.trim() || null,
          attId,
          billId,
          actor.organizationId,
        ]
      );

      await client.query(`DELETE FROM purchase_items WHERE bill_id = $1`, [billId]);
      for (const it of preparedItems) {
        await client.query(
          `INSERT INTO purchase_items (id, bill_id, description, category_id, quantity, unit, rate_paisa, line_total_paisa, po_item_id)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
          [it.id, billId, it.description, it.categoryId, it.quantity, it.unit, it.ratePaisa, it.lineTotalPaisa, it.poItemId]
        );
      }

      if (attId) {
        await client.query(
          `UPDATE attachments SET entity_type = 'purchase_bill', entity_id = $1 WHERE id = $2 AND organization_id = $3`,
          [billId, attId, actor.organizationId]
        );
      }

      for (const poRef of new Set([existing.po_id, poId].filter(Boolean) as string[])) {
        await this.recalculatePoStatus(client, poRef);
      }

      const diff = newTotalPaisa - toNum(existing.total_paisa);
      if (diff !== 0) {
        await client.query(
          `INSERT INTO ledger_entries (id, organization_id, vendor_id, entry_type, source_type, source_id, reference_code, debit_paisa, credit_paisa, entry_date, description, entered_by, entered_by_name, is_demo, created_at)
           VALUES ($1, $2, $3, 'adjustment', 'purchase_bill', $4, $5, $6, $7, $8, $9, $10, $11, FALSE, NOW())`,
          [
            crypto.randomUUID(),
            actor.organizationId,
            existing.vendor_id,
            billId,
            `${existing.internal_ref}-ADJ`,
            diff > 0 ? diff : 0,
            diff < 0 ? Math.abs(diff) : 0,
            input.billDate,
            `Bill ${existing.internal_ref} Adjustment (${diff > 0 ? "+" : "-"}${(
              Math.abs(diff) / 100
            ).toFixed(2)} PKR) - Reason: ${input.reason.trim()}`,
            actor.id,
            actor.name,
          ]
        );
      }

      await this.insertAudit(
        client,
        actor,
        "update",
        "purchase_bill",
        billId,
        { bill: existing, items: oldItemsRes.rows },
        {
          totalPaisa: newTotalPaisa,
          mode: input.mode,
          billDate: input.billDate,
          vendorBillNumber: input.vendorBillNumber,
          itemsCount: preparedItems.length,
        },
        input.reason.trim()
      );
    });

    const updated = await this.getBill(actor.organizationId, billId);
    if (!updated) throw new Error("Failed to load updated bill");
    return updated;
  }

  async voidPurchaseBill(actor: SessionUser, billId: string, reason: string): Promise<PurchaseBill> {
    if (!isUuid(billId)) throw new Error("Purchase bill not found");
    await this.withTx(async (client) => {
      const bRes = await client.query<{
        id: string;
        vendor_id: string;
        internal_ref: string;
        total_paisa: number;
        po_id: string | null;
        status: "posted" | "voided";
      }>(`SELECT id, vendor_id, internal_ref, total_paisa, po_id, status FROM purchase_bills WHERE id = $1 AND organization_id = $2`, [
        billId,
        actor.organizationId,
      ]);
      const bill = bRes.rows[0];
      if (!bill) throw new Error("Purchase bill not found");
      if (bill.status === "voided") throw new Error("Purchase bill is already voided");

      const allocs = await client.query<{ amt: number }>(
        `SELECT COALESCE(SUM(allocated_paisa), 0) AS amt FROM payment_allocations WHERE purchase_bill_id = $1 AND status = 'active'`,
        [billId]
      );
      if (toNum(allocs.rows[0]?.amt) > 0) {
        throw new Error(
          "Cannot void a bill that has active payment allocations. Void or re-allocate the linked payment(s) first."
        );
      }

      await client.query(
        `UPDATE purchase_bills SET status = 'voided', void_reason = $1, voided_at = NOW(), voided_by = $2 WHERE id = $3`,
        [reason.trim(), actor.id, billId]
      );

      if (bill.po_id) {
        await this.recalculatePoStatus(client, bill.po_id);
      }

      await client.query(
        `INSERT INTO ledger_entries (id, organization_id, vendor_id, entry_type, source_type, source_id, reference_code, debit_paisa, credit_paisa, entry_date, description, entered_by, entered_by_name, is_demo, created_at)
         VALUES ($1, $2, $3, 'reversal', 'purchase_bill', $4, $5, 0, $6, $7, $8, $9, $10, FALSE, NOW())`,
        [
          crypto.randomUUID(),
          actor.organizationId,
          bill.vendor_id,
          bill.id,
          `${bill.internal_ref}-REV`,
          toNum(bill.total_paisa),
          todayDatePK(),
          `VOID / REVERSAL of Bill ${bill.internal_ref} - Reason: ${reason.trim()}`,
          actor.id,
          actor.name,
        ]
      );

      await this.insertAudit(
        client,
        actor,
        "void",
        "purchase_bill",
        billId,
        { status: "posted", totalPaisa: toNum(bill.total_paisa) },
        { status: "voided" },
        reason.trim()
      );
    });

    const updated = await this.getBill(actor.organizationId, billId);
    if (!updated) throw new Error("Bill not found after void");
    return updated;
  }

  // ---------------- PAYMENTS & ALLOCATIONS ----------------
  private async hydratePayments(
    client: PoolClient,
    rows: Array<{
      id: string;
      organization_id: string;
      vendor_id: string;
      vendor_name: string;
      voucher_number: string;
      payment_date: string;
      amount_paisa: number;
      method: Payment["method"];
      reference: string | null;
      notes: string | null;
      attachment_id: string | null;
      attachment_file_name: string | null;
      status: "posted" | "voided";
      void_reason: string | null;
      voided_at: unknown;
      voided_by: string | null;
      is_demo: boolean;
      entered_by: string | null;
      entered_by_name: string | null;
      created_at: unknown;
    }>
  ): Promise<Payment[]> {
    if (rows.length === 0) return [];
    const paymentIds = rows.map((r) => r.id);
    const allocRes = await client.query<{
      id: string;
      organization_id: string;
      payment_id: string;
      purchase_bill_id: string | null;
      bill_internal_ref: string | null;
      vendor_bill_number: string | null;
      bill_date: string | null;
      allocated_paisa: number;
      status: "active" | "voided";
      created_at: unknown;
    }>(
      `SELECT pa.*, pb.internal_ref AS bill_internal_ref, pb.vendor_bill_number, pb.bill_date
       FROM payment_allocations pa
       LEFT JOIN purchase_bills pb ON pb.id = pa.purchase_bill_id
       WHERE pa.payment_id = ANY($1::uuid[])
       ORDER BY pa.created_at ASC`,
      [paymentIds]
    );

    const byPayment = new Map<string, NonNullable<Payment["allocations"]>>();
    for (const a of allocRes.rows) {
      const arr = byPayment.get(a.payment_id) ?? [];
      arr.push({
        id: a.id,
        organizationId: a.organization_id,
        paymentId: a.payment_id,
        purchaseBillId: a.purchase_bill_id,
        billInternalRef: a.bill_internal_ref,
        vendorBillNumber: a.vendor_bill_number,
        billDate: a.bill_date ? toDateStr(a.bill_date) : null,
        allocatedPaisa: toNum(a.allocated_paisa),
        status: a.status,
        createdAt: toIsoString(a.created_at),
      });
      byPayment.set(a.payment_id, arr);
    }

    return rows.map((r) => {
      const allocs = byPayment.get(r.id) ?? [];
      const activeAllocs = allocs.filter((a) => a.status === "active");
      const allocatedToBillsPaisa = activeAllocs
        .filter((a) => a.purchaseBillId !== null)
        .reduce((s, a) => s + a.allocatedPaisa, 0);
      const unallocatedAdvancePaisa = activeAllocs
        .filter((a) => a.purchaseBillId === null)
        .reduce((s, a) => s + a.allocatedPaisa, 0);

      return {
        id: r.id,
        organizationId: r.organization_id,
        vendorId: r.vendor_id,
        vendorName: r.vendor_name,
        voucherNumber: r.voucher_number,
        paymentDate: toDateStr(r.payment_date),
        amountPaisa: toNum(r.amount_paisa),
        allocatedToBillsPaisa,
        unallocatedAdvancePaisa,
        method: r.method,
        reference: r.reference,
        notes: r.notes,
        attachmentId: r.attachment_id,
        attachmentFileName: r.attachment_file_name,
        status: r.status,
        voidReason: r.void_reason,
        voidedAt: r.voided_at ? toIsoString(r.voided_at) : null,
        voidedBy: r.voided_by,
        isDemo: Boolean(r.is_demo),
        enteredBy: r.entered_by,
        enteredByName: r.entered_by_name ?? undefined,
        createdAt: toIsoString(r.created_at),
        allocations: allocs,
      };
    });
  }

  async listPayments(orgId: string, params: PaymentFilterParams): Promise<PaginatedResult<Payment>> {
    const pool = await ensurePostgresReady();
    const client = await pool.connect();
    try {
      const page = Math.max(1, params.page ?? 1);
      const pageSize = Math.min(200, Math.max(1, params.pageSize ?? 25));

      const where: string[] = ["pay.organization_id = $1"];
      const args: unknown[] = [orgId];
      let idx = 2;

      if (params.vendorId && params.vendorId !== "all") {
        if (!isUuid(params.vendorId)) return { items: [], total: 0, page, pageSize };
        where.push(`pay.vendor_id = $${idx++}`);
        args.push(params.vendorId);
      }
      if (params.method && params.method !== "all") {
        where.push(`pay.method = $${idx++}`);
        args.push(params.method);
      }
      if (params.status && params.status !== "all") {
        where.push(`pay.status = $${idx++}`);
        args.push(params.status);
      }
      if (params.dateFrom) {
        where.push(`pay.payment_date >= $${idx++}`);
        args.push(params.dateFrom);
      }
      if (params.dateTo) {
        where.push(`pay.payment_date <= $${idx++}`);
        args.push(params.dateTo);
      }
      if (params.search && params.search.trim().length > 0) {
        const q = `%${params.search.trim().toLowerCase()}%`;
        where.push(
          `(LOWER(pay.voucher_number) LIKE $${idx} OR LOWER(COALESCE(pay.reference, '')) LIKE $${idx} OR LOWER(v.name) LIKE $${idx} OR LOWER(COALESCE(pay.notes, '')) LIKE $${idx})`
        );
        args.push(q);
        idx++;
      }

      const whereSql = where.join(" AND ");
      const countRes = await client.query<{ cnt: number }>(
        `SELECT COUNT(*)::int AS cnt FROM payments pay JOIN vendors v ON v.id = pay.vendor_id WHERE ${whereSql}`,
        args
      );
      const rowsRes = await client.query(
        `SELECT pay.*, v.name AS vendor_name, att.file_name AS attachment_file_name, p.name AS entered_by_name
         FROM payments pay
         JOIN vendors v ON v.id = pay.vendor_id
         LEFT JOIN attachments att ON att.id = pay.attachment_id
         LEFT JOIN profiles p ON p.id = pay.entered_by
         WHERE ${whereSql}
         ORDER BY pay.payment_date DESC, pay.created_at DESC
         LIMIT $${idx} OFFSET $${idx + 1}`,
        [...args, pageSize, (page - 1) * pageSize]
      );

      return {
        items: await this.hydratePayments(client, rowsRes.rows),
        total: toNum(countRes.rows[0]?.cnt),
        page,
        pageSize,
      };
    } finally {
      client.release();
    }
  }

  async getPayment(orgId: string, paymentId: string): Promise<Payment | null> {
    if (!isUuid(paymentId) || !isUuid(orgId)) return null;
    const pool = await ensurePostgresReady();
    const client = await pool.connect();
    try {
      const res = await client.query(
        `SELECT pay.*, v.name AS vendor_name, att.file_name AS attachment_file_name, p.name AS entered_by_name
         FROM payments pay
         JOIN vendors v ON v.id = pay.vendor_id
         LEFT JOIN attachments att ON att.id = pay.attachment_id
         LEFT JOIN profiles p ON p.id = pay.entered_by
         WHERE pay.id = $1 AND pay.organization_id = $2`,
        [paymentId, orgId]
      );
      if (res.rows.length === 0) return null;
      return (await this.hydratePayments(client, res.rows))[0] ?? null;
    } finally {
      client.release();
    }
  }

  async createPayment(actor: SessionUser, input: CreatePaymentInput): Promise<Payment> {
    if (!isUuid(input.vendorId)) throw new Error("Selected vendor not found");
    const paymentId = await this.withTx(async (client) => {
      const vRes = await client.query<{ id: string; name: string }>(
        `SELECT id, name FROM vendors WHERE id = $1 AND organization_id = $2`,
        [input.vendorId, actor.organizationId]
      );
      if (vRes.rows.length === 0) throw new Error("Selected vendor not found");

      const candidates = [];
      for (const a of input.allocations) {
        if (!isUuid(a.purchaseBillId)) throw new Error("Referenced purchase bill does not exist");
        const billRes = await client.query<{
          id: string;
          vendor_id: string;
          status: "posted" | "voided";
          total_paisa: number;
          allocated_paisa: number;
        }>(
          `SELECT b.id, b.vendor_id, b.status, b.total_paisa,
                  COALESCE((SELECT SUM(pa.allocated_paisa) FROM payment_allocations pa WHERE pa.purchase_bill_id = b.id AND pa.status = 'active'), 0) AS allocated_paisa
           FROM purchase_bills b
           WHERE b.id = $1 AND b.organization_id = $2`,
          [a.purchaseBillId, actor.organizationId]
        );
        const billRow = billRes.rows[0];
        if (!billRow) throw new Error("Referenced purchase bill does not exist");
        if (billRow.vendor_id !== input.vendorId) {
          throw new Error("Allocation bill does not belong to the selected vendor");
        }
        if (billRow.status !== "posted") {
          throw new Error("Cannot allocate payment to a voided purchase bill");
        }
        candidates.push({
          purchaseBillId: a.purchaseBillId,
          allocatedPaisa: a.allocatedPaisa,
          billRemainingPaisa: Math.max(0, toNum(billRow.total_paisa) - toNum(billRow.allocated_paisa)),
        });
      }

      const validated = validatePaymentAllocations(Math.round(input.amountPaisa), candidates);
      const id = crypto.randomUUID();
      const voucherNumber = await this.generateSequenceRef(
        client,
        actor.organizationId,
        "payments",
        "voucher_number",
        "PV"
      );
      const attId = input.attachmentId && isUuid(input.attachmentId) ? input.attachmentId : null;

      await client.query(
        `INSERT INTO payments (id, organization_id, vendor_id, voucher_number, payment_date, amount_paisa, method, reference, notes, attachment_id, status, is_demo, entered_by, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'posted', FALSE, $11, NOW())`,
        [
          id,
          actor.organizationId,
          input.vendorId,
          voucherNumber,
          input.paymentDate,
          Math.round(input.amountPaisa),
          input.method,
          input.reference?.trim() || null,
          input.notes?.trim() || null,
          attId,
          actor.id,
        ]
      );

      for (const alloc of validated.normalizedAllocations) {
        await client.query(
          `INSERT INTO payment_allocations (id, organization_id, payment_id, purchase_bill_id, allocated_paisa, status, created_at)
           VALUES ($1, $2, $3, $4, $5, 'active', NOW())`,
          [crypto.randomUUID(), actor.organizationId, id, alloc.purchaseBillId, alloc.allocatedPaisa]
        );
      }

      if (validated.unallocatedAdvancePaisa > 0) {
        await client.query(
          `INSERT INTO payment_allocations (id, organization_id, payment_id, purchase_bill_id, allocated_paisa, status, created_at)
           VALUES ($1, $2, $3, NULL, $4, 'active', NOW())`,
          [crypto.randomUUID(), actor.organizationId, id, validated.unallocatedAdvancePaisa]
        );
      }

      if (attId) {
        await client.query(
          `UPDATE attachments SET entity_type = 'payment', entity_id = $1 WHERE id = $2 AND organization_id = $3`,
          [id, attId, actor.organizationId]
        );
      }

      const advanceLabel =
        validated.unallocatedAdvancePaisa > 0
          ? ` (incl. Rs. ${(validated.unallocatedAdvancePaisa / 100).toLocaleString("en-PK", {
              minimumFractionDigits: 2,
            })} Advance)`
          : "";
      const desc = `Payment ${voucherNumber} (${input.method}${
        input.reference ? ` - ${input.reference.trim()}` : ""
      })${advanceLabel}${input.notes ? ` - ${input.notes.trim()}` : ""}`;

      await client.query(
        `INSERT INTO ledger_entries (id, organization_id, vendor_id, entry_type, source_type, source_id, reference_code, debit_paisa, credit_paisa, entry_date, description, entered_by, entered_by_name, is_demo, created_at)
         VALUES ($1, $2, $3, 'payment', 'payment', $4, $5, 0, $6, $7, $8, $9, $10, FALSE, NOW())`,
        [
          crypto.randomUUID(),
          actor.organizationId,
          input.vendorId,
          id,
          voucherNumber,
          Math.round(input.amountPaisa),
          input.paymentDate,
          desc,
          actor.id,
          actor.name,
        ]
      );

      await this.insertAudit(
        client,
        actor,
        "create",
        "payment",
        id,
        null,
        {
          voucherNumber,
          vendorId: input.vendorId,
          amountPaisa: input.amountPaisa,
          allocations: validated.normalizedAllocations,
          unallocatedAdvancePaisa: validated.unallocatedAdvancePaisa,
        },
        "Recorded vendor payment"
      );
      return id;
    });

    const payment = await this.getPayment(actor.organizationId, paymentId);
    if (!payment) throw new Error("Failed to load created payment");
    return payment;
  }

  async updatePaymentAllocations(
    actor: SessionUser,
    paymentId: string,
    input: { allocations: { purchaseBillId: string; allocatedPaisa: number }[]; reason: string }
  ): Promise<Payment> {
    if (!isUuid(paymentId)) throw new Error("Payment not found");
    await this.withTx(async (client) => {
      const pRes = await client.query<{
        id: string;
        vendor_id: string;
        voucher_number: string;
        amount_paisa: number;
        status: "posted" | "voided";
      }>(
        `SELECT id, vendor_id, voucher_number, amount_paisa, status
         FROM payments WHERE id = $1 AND organization_id = $2`,
        [paymentId, actor.organizationId]
      );
      const payment = pRes.rows[0];
      if (!payment) throw new Error("Payment not found");
      if (payment.status === "voided") {
        throw new Error("Cannot update allocations on a voided payment");
      }

      const prevAllocs = await client.query(
        `SELECT purchase_bill_id, allocated_paisa FROM payment_allocations WHERE payment_id = $1 AND status = 'active'`,
        [paymentId]
      );

      const candidates = [];
      for (const a of input.allocations) {
        if (!isUuid(a.purchaseBillId)) throw new Error("Referenced purchase bill does not exist");
        const billRes = await client.query<{
          id: string;
          vendor_id: string;
          status: "posted" | "voided";
          total_paisa: number;
          other_allocated_paisa: number;
        }>(
          `SELECT b.id, b.vendor_id, b.status, b.total_paisa,
                  COALESCE((
                    SELECT SUM(pa.allocated_paisa)
                    FROM payment_allocations pa
                    WHERE pa.purchase_bill_id = b.id AND pa.status = 'active' AND pa.payment_id <> $3
                  ), 0) AS other_allocated_paisa
           FROM purchase_bills b
           WHERE b.id = $1 AND b.organization_id = $2`,
          [a.purchaseBillId, actor.organizationId, paymentId]
        );
        const billRow = billRes.rows[0];
        if (!billRow) throw new Error("Referenced purchase bill does not exist");
        if (billRow.vendor_id !== payment.vendor_id) {
          throw new Error("Allocation bill does not belong to this payment's vendor");
        }
        if (billRow.status !== "posted") {
          throw new Error("Cannot allocate payment to a voided purchase bill");
        }
        candidates.push({
          purchaseBillId: a.purchaseBillId,
          allocatedPaisa: a.allocatedPaisa,
          billRemainingPaisa: Math.max(0, toNum(billRow.total_paisa) - toNum(billRow.other_allocated_paisa)),
        });
      }

      const validated = validatePaymentAllocations(toNum(payment.amount_paisa), candidates);

      await client.query(`DELETE FROM payment_allocations WHERE payment_id = $1 AND organization_id = $2`, [
        paymentId,
        actor.organizationId,
      ]);

      for (const alloc of validated.normalizedAllocations) {
        await client.query(
          `INSERT INTO payment_allocations (id, organization_id, payment_id, purchase_bill_id, allocated_paisa, status, created_at)
           VALUES ($1, $2, $3, $4, $5, 'active', NOW())`,
          [crypto.randomUUID(), actor.organizationId, paymentId, alloc.purchaseBillId, alloc.allocatedPaisa]
        );
      }

      if (validated.unallocatedAdvancePaisa > 0) {
        await client.query(
          `INSERT INTO payment_allocations (id, organization_id, payment_id, purchase_bill_id, allocated_paisa, status, created_at)
           VALUES ($1, $2, $3, NULL, $4, 'active', NOW())`,
          [crypto.randomUUID(), actor.organizationId, paymentId, validated.unallocatedAdvancePaisa]
        );
      }

      await this.insertAudit(
        client,
        actor,
        "update",
        "payment_allocation",
        paymentId,
        { allocations: prevAllocs.rows },
        {
          voucherNumber: payment.voucher_number,
          allocations: validated.normalizedAllocations,
          unallocatedAdvancePaisa: validated.unallocatedAdvancePaisa,
        },
        input.reason.trim()
      );
    });

    const updated = await this.getPayment(actor.organizationId, paymentId);
    if (!updated) throw new Error("Failed to load updated payment");
    return updated;
  }

  async voidPayment(actor: SessionUser, paymentId: string, reason: string): Promise<Payment> {
    if (!isUuid(paymentId)) throw new Error("Payment not found");
    await this.withTx(async (client) => {
      const pRes = await client.query<{
        id: string;
        vendor_id: string;
        voucher_number: string;
        amount_paisa: number;
        status: "posted" | "voided";
      }>(
        `SELECT id, vendor_id, voucher_number, amount_paisa, status
         FROM payments WHERE id = $1 AND organization_id = $2`,
        [paymentId, actor.organizationId]
      );
      const payment = pRes.rows[0];
      if (!payment) throw new Error("Payment not found");
      if (payment.status === "voided") throw new Error("Payment is already voided");

      await client.query(
        `UPDATE payments SET status = 'voided', void_reason = $1, voided_at = NOW(), voided_by = $2 WHERE id = $3`,
        [reason.trim(), actor.id, paymentId]
      );
      await client.query(`UPDATE payment_allocations SET status = 'voided' WHERE payment_id = $1`, [paymentId]);

      await client.query(
        `INSERT INTO ledger_entries (id, organization_id, vendor_id, entry_type, source_type, source_id, reference_code, debit_paisa, credit_paisa, entry_date, description, entered_by, entered_by_name, is_demo, created_at)
         VALUES ($1, $2, $3, 'reversal', 'payment', $4, $5, $6, 0, $7, $8, $9, $10, FALSE, NOW())`,
        [
          crypto.randomUUID(),
          actor.organizationId,
          payment.vendor_id,
          payment.id,
          `${payment.voucher_number}-REV`,
          toNum(payment.amount_paisa),
          todayDatePK(),
          `VOID / REVERSAL of Payment ${payment.voucher_number} - Reason: ${reason.trim()}`,
          actor.id,
          actor.name,
        ]
      );

      await this.insertAudit(
        client,
        actor,
        "void",
        "payment",
        paymentId,
        { status: "posted", amountPaisa: toNum(payment.amount_paisa) },
        { status: "voided" },
        reason.trim()
      );
    });

    const updated = await this.getPayment(actor.organizationId, paymentId);
    if (!updated) throw new Error("Payment not found after void");
    return updated;
  }

  // ---------------- VENDOR LEDGER ----------------
  async getVendorLedger(
    orgId: string,
    vendorId: string,
    dateFrom?: string,
    dateTo?: string
  ): Promise<{
    openingCarryForwardPaisa: number;
    closingBalancePaisa: number;
    entries: LedgerEntry[];
  }> {
    if (!isUuid(vendorId) || !isUuid(orgId)) {
      return { openingCarryForwardPaisa: 0, closingBalancePaisa: 0, entries: [] };
    }
    const pool = await ensurePostgresReady();
    const res = await pool.query<{
      id: string;
      organization_id: string;
      vendor_id: string;
      entry_type: LedgerEntry["entryType"];
      source_type: LedgerEntry["sourceType"];
      source_id: string;
      reference_code: string;
      debit_paisa: number;
      credit_paisa: number;
      entry_date: string;
      description: string;
      entered_by: string | null;
      entered_by_name: string;
      is_demo: boolean;
      created_at: unknown;
    }>(
      `SELECT * FROM ledger_entries
       WHERE organization_id = $1 AND vendor_id = $2
       ORDER BY entry_date ASC, CASE WHEN entry_type = 'opening_balance' THEN 0 ELSE 1 END ASC, created_at ASC, id ASC`,
      [orgId, vendorId]
    );

    const raw: RawLedgerRow[] = res.rows.map((r) => ({
      id: r.id,
      organizationId: r.organization_id,
      vendorId: r.vendor_id,
      entryType: r.entry_type,
      sourceType: r.source_type,
      sourceId: r.source_id,
      referenceCode: r.reference_code,
      debitPaisa: toNum(r.debit_paisa),
      creditPaisa: toNum(r.credit_paisa),
      entryDate: toDateStr(r.entry_date),
      description: r.description,
      enteredBy: r.entered_by,
      enteredByName: r.entered_by_name,
      isDemo: Boolean(r.is_demo),
      createdAt: toIsoString(r.created_at),
    }));

    const fullLedger = computeRunningLedger(raw, 0);
    let openingCarryForwardPaisa = 0;
    const filtered = fullLedger.filter((entry) => {
      if (dateFrom && entry.entryDate < dateFrom) {
        openingCarryForwardPaisa = entry.runningBalancePaisa;
        return false;
      }
      if (dateTo && entry.entryDate > dateTo) {
        return false;
      }
      return true;
    });

    const closingBalancePaisa =
      filtered.length > 0 ? filtered[filtered.length - 1].runningBalancePaisa : openingCarryForwardPaisa;

    return { openingCarryForwardPaisa, closingBalancePaisa, entries: filtered };
  }

  // ---------------- DASHBOARD & AGING ----------------
  async getDashboardStats(
    orgId: string,
    dateFrom?: string,
    dateTo?: string
  ): Promise<DashboardStats> {
    const pool = await ensurePostgresReady();
    const org = await this.getOrganization(orgId);
    const thresholds = org.preferences.agingThresholds;
    const asOfDate = dateTo || todayDatePK();

    const vbRes = await pool.query<{ id: string; name: string; status: string; balance_paisa: number }>(
      `SELECT v.id, v.name, v.status,
              COALESCE(SUM(le.debit_paisa - le.credit_paisa), 0) AS balance_paisa
       FROM vendors v
       LEFT JOIN ledger_entries le ON le.vendor_id = v.id AND le.organization_id = v.organization_id
       WHERE v.organization_id = $1
       GROUP BY v.id, v.name, v.status`,
      [orgId]
    );

    let allTimeTotalPayablePaisa = 0;
    let allTimeTotalAdvancePaisa = 0;
    let allTimeActiveVendors = 0;
    for (const vb of vbRes.rows) {
      if (vb.status === "active") allTimeActiveVendors++;
      const bal = toNum(vb.balance_paisa);
      if (bal > 0) allTimeTotalPayablePaisa += bal;
      else if (bal < 0) allTimeTotalAdvancePaisa += Math.abs(bal);
    }

    const agingRows = await this.getAgingReport(orgId, asOfDate);
    const bucketTotals = {
      "0-30": { amountPaisa: 0, billCount: 0, label: `0–${thresholds[0]} Days` },
      "31-60": { amountPaisa: 0, billCount: 0, label: `${thresholds[0] + 1}–${thresholds[1]} Days` },
      "61-90": { amountPaisa: 0, billCount: 0, label: `${thresholds[1] + 1}–${thresholds[2]} Days` },
      "90+": { amountPaisa: 0, billCount: 0, label: `${thresholds[2]}+ Days` },
    };
    let allTimeOverduePayablesPaisa = 0;
    for (const ar of agingRows) {
      bucketTotals[ar.bucket].amountPaisa += ar.remainingPaisa;
      bucketTotals[ar.bucket].billCount += 1;
      if (ar.ageDays > thresholds[0]) allTimeOverduePayablesPaisa += ar.remainingPaisa;
    }

    const billArgs: unknown[] = [orgId];
    let bIdx = 2;
    let billDateSql = "";
    if (dateFrom) {
      billDateSql += ` AND b.bill_date >= $${bIdx++}`;
      billArgs.push(dateFrom);
    }
    if (dateTo) {
      billDateSql += ` AND b.bill_date <= $${bIdx++}`;
      billArgs.push(dateTo);
    }

    const payArgs: unknown[] = [orgId];
    let pIdx = 2;
    let payDateSql = "";
    if (dateFrom) {
      payDateSql += ` AND p.payment_date >= $${pIdx++}`;
      payArgs.push(dateFrom);
    }
    if (dateTo) {
      payDateSql += ` AND p.payment_date <= $${pIdx++}`;
      payArgs.push(dateTo);
    }

    const [periodBillRes, periodPayRes, simpleCatRes, itemCatRes, monthlyPurRes, monthlyPayRes, topPurRes, vCatsRes, demoRes] =
      await Promise.all([
        pool.query<{ total: number; cnt: number }>(
          `SELECT COALESCE(SUM(b.total_paisa), 0) AS total, COUNT(*)::int AS cnt
           FROM purchase_bills b WHERE b.organization_id = $1 AND b.status = 'posted'${billDateSql}`,
          billArgs
        ),
        pool.query<{ total: number; cnt: number }>(
          `SELECT COALESCE(SUM(p.amount_paisa), 0) AS total, COUNT(*)::int AS cnt
           FROM payments p WHERE p.organization_id = $1 AND p.status = 'posted'${payDateSql}`,
          payArgs
        ),
        pool.query<{ cat_id: string; cat_name: string; total_paisa: number; bill_count: number }>(
          `SELECT vc.id AS cat_id, vc.name AS cat_name, SUM(b.total_paisa) AS total_paisa, COUNT(*)::int AS bill_count
           FROM purchase_bills b
           JOIN vendor_categories vc ON vc.id = b.primary_category_id
           WHERE b.organization_id = $1 AND b.status = 'posted' AND b.mode = 'simple'${billDateSql}
           GROUP BY vc.id, vc.name`,
          billArgs
        ),
        pool.query<{ cat_id: string; cat_name: string; total_paisa: number; bill_count: number }>(
          `SELECT vc.id AS cat_id, vc.name AS cat_name, SUM(pi.line_total_paisa) AS total_paisa, COUNT(DISTINCT b.id)::int AS bill_count
           FROM purchase_items pi
           JOIN purchase_bills b ON b.id = pi.bill_id
           JOIN vendor_categories vc ON vc.id = pi.category_id
           WHERE b.organization_id = $1 AND b.status = 'posted' AND b.mode = 'itemized'${billDateSql}
           GROUP BY vc.id, vc.name`,
          billArgs
        ),
        pool.query<{ ym: string; total: number }>(
          `SELECT TO_CHAR(b.bill_date, 'YYYY-MM') AS ym, SUM(b.total_paisa) AS total
           FROM purchase_bills b WHERE b.organization_id = $1 AND b.status = 'posted'${billDateSql}
           GROUP BY ym ORDER BY ym ASC`,
          billArgs
        ),
        pool.query<{ ym: string; total: number }>(
          `SELECT TO_CHAR(p.payment_date, 'YYYY-MM') AS ym, SUM(p.amount_paisa) AS total
           FROM payments p WHERE p.organization_id = $1 AND p.status = 'posted'${payDateSql}
           GROUP BY ym ORDER BY ym ASC`,
          payArgs
        ),
        pool.query<{ vendor_id: string; vendor_name: string; purchases_paisa: number }>(
          `SELECT v.id AS vendor_id, v.name AS vendor_name, COALESCE(SUM(b.total_paisa), 0) AS purchases_paisa
           FROM vendors v
           JOIN purchase_bills b ON b.vendor_id = v.id
           WHERE b.organization_id = $1 AND b.status = 'posted'${billDateSql}
           GROUP BY v.id, v.name
           ORDER BY purchases_paisa DESC
           LIMIT 6`,
          billArgs
        ),
        pool.query<{ vendor_id: string; cat_name: string }>(
          `SELECT vcl.vendor_id, vc.name AS cat_name
           FROM vendor_category_links vcl
           JOIN vendor_categories vc ON vc.id = vcl.category_id
           WHERE vc.organization_id = $1`,
          [orgId]
        ),
        pool.query<{ has_demo: boolean }>(
          `SELECT EXISTS(SELECT 1 FROM vendors WHERE organization_id = $1 AND is_demo = TRUE) AS has_demo`,
          [orgId]
        ),
      ]);

    const catAgg = new Map<string, { categoryId: string; categoryName: string; totalPaisa: number; billCount: number }>();
    for (const r of [...simpleCatRes.rows, ...itemCatRes.rows]) {
      const existing = catAgg.get(r.cat_id);
      if (existing) {
        existing.totalPaisa += toNum(r.total_paisa);
        existing.billCount += toNum(r.bill_count);
      } else {
        catAgg.set(r.cat_id, {
          categoryId: r.cat_id,
          categoryName: r.cat_name,
          totalPaisa: toNum(r.total_paisa),
          billCount: toNum(r.bill_count),
        });
      }
    }

    const monthSet = new Set<string>([
      ...monthlyPurRes.rows.map((m) => m.ym),
      ...monthlyPayRes.rows.map((m) => m.ym),
    ]);
    const purchMap = new Map(monthlyPurRes.rows.map((m) => [m.ym, toNum(m.total)]));
    const payMap = new Map(monthlyPayRes.rows.map((m) => [m.ym, toNum(m.total)]));
    const monthlyTrend = Array.from(monthSet)
      .sort()
      .map((ym) => {
        const [y, m] = ym.split("-").map(Number);
        const dt = new Date(Date.UTC(y, m - 1, 1));
        return {
          month: ym,
          label: dt.toLocaleDateString("en-US", { month: "short", year: "2-digit", timeZone: "UTC" }),
          purchasesPaisa: purchMap.get(ym) ?? 0,
          paymentsPaisa: payMap.get(ym) ?? 0,
        };
      });

    const balByVendor = new Map(vbRes.rows.map((v) => [v.id, toNum(v.balance_paisa)]));
    const topVendorsByPurchase = topPurRes.rows.map((r) => ({
      vendorId: r.vendor_id,
      vendorName: r.vendor_name,
      purchasesPaisa: toNum(r.purchases_paisa),
      outstandingPaisa: balByVendor.get(r.vendor_id) ?? 0,
    }));

    const vendorCatNames = new Map<string, string[]>();
    for (const vc of vCatsRes.rows) {
      const arr = vendorCatNames.get(vc.vendor_id) ?? [];
      arr.push(vc.cat_name);
      vendorCatNames.set(vc.vendor_id, arr);
    }

    const highestOutstandingVendors = vbRes.rows
      .filter((v) => toNum(v.balance_paisa) > 0)
      .sort((a, b) => toNum(b.balance_paisa) - toNum(a.balance_paisa))
      .slice(0, 6)
      .map((v) => ({
        vendorId: v.id,
        vendorName: v.name,
        categories: vendorCatNames.get(v.id) ?? [],
        balancePaisa: toNum(v.balance_paisa),
      }));

    const [recentPurchasesRes, recentPaymentsRes] = await Promise.all([
      this.listBills(orgId, { page: 1, pageSize: 5 }),
      this.listPayments(orgId, { page: 1, pageSize: 5 }),
    ]);

    return {
      allTimeTotalPayablePaisa,
      allTimeTotalAdvancePaisa,
      allTimeActiveVendors,
      allTimeOverduePayablesPaisa,
      periodPurchasesPaisa: toNum(periodBillRes.rows[0]?.total),
      periodPaymentsPaisa: toNum(periodPayRes.rows[0]?.total),
      periodBillCount: toNum(periodBillRes.rows[0]?.cnt),
      periodPaymentCount: toNum(periodPayRes.rows[0]?.cnt),
      hasDemoData: Boolean(demoRes.rows[0]?.has_demo),
      categoryBreakdown: Array.from(catAgg.values()).sort((a, b) => b.totalPaisa - a.totalPaisa),
      monthlyTrend,
      topVendorsByPurchase,
      highestOutstandingVendors,
      agingBuckets: [
        { bucket: "0-30", ...bucketTotals["0-30"] },
        { bucket: "31-60", ...bucketTotals["31-60"] },
        { bucket: "61-90", ...bucketTotals["61-90"] },
        { bucket: "90+", ...bucketTotals["90+"] },
      ],
      recentPurchases: recentPurchasesRes.items,
      recentPayments: recentPaymentsRes.items,
    };
  }

  async getAgingReport(orgId: string, asOfDate?: string): Promise<AgingReportRow[]> {
    const pool = await ensurePostgresReady();
    const org = await this.getOrganization(orgId);
    const refDate = asOfDate || todayDatePK();

    const res = await pool.query<{
      id: string;
      internal_ref: string;
      vendor_bill_number: string | null;
      vendor_id: string;
      vendor_name: string;
      bill_date: string;
      total_paisa: number;
      allocated_paisa: number;
    }>(
      `SELECT b.id, b.internal_ref, b.vendor_bill_number, b.vendor_id, v.name AS vendor_name,
              b.bill_date, b.total_paisa,
              COALESCE((SELECT SUM(pa.allocated_paisa) FROM payment_allocations pa WHERE pa.purchase_bill_id = b.id AND pa.status = 'active'), 0) AS allocated_paisa
       FROM purchase_bills b
       JOIN vendors v ON v.id = b.vendor_id
       WHERE b.organization_id = $1 AND b.status = 'posted' AND b.bill_date <= $2
       ORDER BY b.bill_date ASC`,
      [orgId, refDate]
    );

    const result: AgingReportRow[] = [];
    for (const r of res.rows) {
      const total = toNum(r.total_paisa);
      const allocated = toNum(r.allocated_paisa);
      const remainingPaisa = Math.max(0, total - allocated);
      if (remainingPaisa <= 0) continue;
      const billDateStr = toDateStr(r.bill_date);
      const { bucket, ageDays } = classifyAgingBucket(
        billDateStr,
        refDate,
        org.preferences.agingThresholds
      );
      result.push({
        billId: r.id,
        internalRef: r.internal_ref,
        vendorBillNumber: r.vendor_bill_number,
        vendorId: r.vendor_id,
        vendorName: r.vendor_name,
        billDate: billDateStr,
        totalPaisa: total,
        allocatedPaisa: allocated,
        remainingPaisa,
        ageDays,
        bucket,
      });
    }
    return result;
  }

  // ---------------- ATTACHMENTS ----------------
  async createAttachmentRecord(
    actor: SessionUser,
    input: {
      entityType: "purchase_bill" | "payment" | "vendor";
      entityId: string;
      storagePath: string;
      fileName: string;
      mimeType: string;
      sizeBytes: number;
      content?: Buffer;
    }
  ): Promise<AttachmentRecord> {
    return this.withTx(async (client) => {
      const id = crypto.randomUUID();
      const entityUuid = isUuid(input.entityId) ? input.entityId : crypto.randomUUID();
      const ins = await client.query<{ created_at: unknown }>(
        `INSERT INTO attachments (id, organization_id, entity_type, entity_id, storage_path, file_name, mime_type, size_bytes, uploaded_by, created_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, NOW())
         RETURNING created_at`,
        [
          id,
          actor.organizationId,
          input.entityType,
          entityUuid,
          input.storagePath,
          input.fileName,
          input.mimeType,
          input.sizeBytes,
          actor.id,
        ]
      );
      if (input.content) {
        await client.query(
          `INSERT INTO attachment_blobs (attachment_id, content, created_at) VALUES ($1, $2, NOW())`,
          [id, input.content]
        );
      }
      return {
        id,
        organizationId: actor.organizationId,
        entityType: input.entityType,
        entityId: entityUuid,
        storagePath: input.storagePath,
        fileName: input.fileName,
        mimeType: input.mimeType,
        sizeBytes: input.sizeBytes,
        uploadedBy: actor.id,
        createdAt: toIsoString(ins.rows[0]?.created_at),
      };
    });
  }

  async getAttachment(orgId: string, attachmentId: string): Promise<AttachmentRecord | null> {
    if (!isUuid(attachmentId) || !isUuid(orgId)) return null;
    const pool = await ensurePostgresReady();
    const res = await pool.query<{
      id: string;
      organization_id: string;
      entity_type: AttachmentRecord["entityType"];
      entity_id: string;
      storage_path: string;
      file_name: string;
      mime_type: string;
      size_bytes: number;
      uploaded_by: string | null;
      created_at: unknown;
    }>(`SELECT * FROM attachments WHERE id = $1 AND organization_id = $2`, [attachmentId, orgId]);
    const row = res.rows[0];
    if (!row) return null;
    return {
      id: row.id,
      organizationId: row.organization_id,
      entityType: row.entity_type,
      entityId: row.entity_id,
      storagePath: row.storage_path,
      fileName: row.file_name,
      mimeType: row.mime_type,
      sizeBytes: toNum(row.size_bytes),
      uploadedBy: row.uploaded_by,
      createdAt: toIsoString(row.created_at),
    };
  }

  async getAttachmentBlob(orgId: string, attachmentId: string): Promise<Buffer | null> {
    if (!isUuid(attachmentId) || !isUuid(orgId)) return null;
    const pool = await ensurePostgresReady();
    const res = await pool.query<{ content: Buffer }>(
      `SELECT ab.content
       FROM attachment_blobs ab
       JOIN attachments a ON a.id = ab.attachment_id
       WHERE ab.attachment_id = $1 AND a.organization_id = $2`,
      [attachmentId, orgId]
    );
    return res.rows[0]?.content ?? null;
  }

  async listVendorDocuments(orgId: string, vendorId: string): Promise<AttachmentRecord[]> {
    if (!isUuid(vendorId) || !isUuid(orgId)) return [];
    const pool = await ensurePostgresReady();
    const res = await pool.query<{
      id: string;
      organization_id: string;
      entity_type: AttachmentRecord["entityType"];
      entity_id: string;
      storage_path: string;
      file_name: string;
      mime_type: string;
      size_bytes: number;
      uploaded_by: string | null;
      created_at: unknown;
    }>(
      `SELECT a.* FROM attachments a
       WHERE a.organization_id = $1 AND (
         (a.entity_type = 'vendor' AND a.entity_id = $2)
         OR (a.entity_type = 'purchase_bill' AND a.entity_id IN (SELECT id FROM purchase_bills WHERE vendor_id = $2))
         OR (a.entity_type = 'payment' AND a.entity_id IN (SELECT id FROM payments WHERE vendor_id = $2))
       )
       ORDER BY a.created_at DESC`,
      [orgId, vendorId]
    );
    return res.rows.map((row) => ({
      id: row.id,
      organizationId: row.organization_id,
      entityType: row.entity_type,
      entityId: row.entity_id,
      storagePath: row.storage_path,
      fileName: row.file_name,
      mimeType: row.mime_type,
      sizeBytes: toNum(row.size_bytes),
      uploadedBy: row.uploaded_by,
      createdAt: toIsoString(row.created_at),
    }));
  }

  async linkAttachmentToEntity(
    actor: SessionUser,
    attachmentId: string,
    entityType: "purchase_bill" | "payment",
    entityId: string
  ): Promise<void> {
    if (!isUuid(attachmentId) || !isUuid(entityId)) return;
    await this.withTx(async (client) => {
      await client.query(
        `UPDATE attachments SET entity_type = $1, entity_id = $2 WHERE id = $3 AND organization_id = $4`,
        [entityType, entityId, attachmentId, actor.organizationId]
      );
      const table = entityType === "purchase_bill" ? "purchase_bills" : "payments";
      await client.query(
        `UPDATE ${table} SET attachment_id = $1 WHERE id = $2 AND organization_id = $3`,
        [attachmentId, entityId, actor.organizationId]
      );
    });
  }

  // ---------------- AUDIT LOGS ----------------
  async listAuditLogs(orgId: string, params: AuditFilterParams): Promise<PaginatedResult<AuditLogEntry>> {
    const pool = await ensurePostgresReady();
    const page = Math.max(1, params.page ?? 1);
    const pageSize = Math.min(200, Math.max(1, params.pageSize ?? 40));

    const where: string[] = ["organization_id = $1"];
    const args: unknown[] = [orgId];
    let idx = 2;

    if (params.action && params.action !== "all") {
      where.push(`action = $${idx++}`);
      args.push(params.action);
    }
    if (params.entityType && params.entityType !== "all") {
      where.push(`entity_type = $${idx++}`);
      args.push(params.entityType);
    }
    if (params.actorId && params.actorId !== "all" && isUuid(params.actorId)) {
      where.push(`actor_id = $${idx++}`);
      args.push(params.actorId);
    }
    if (params.dateFrom) {
      where.push(`(timestamp AT TIME ZONE 'Asia/Karachi')::date >= $${idx++}::date`);
      args.push(params.dateFrom);
    }
    if (params.dateTo) {
      where.push(`(timestamp AT TIME ZONE 'Asia/Karachi')::date <= $${idx++}::date`);
      args.push(params.dateTo);
    }
    if (params.search && params.search.trim().length > 0) {
      const q = `%${params.search.trim().toLowerCase()}%`;
      where.push(
        `(LOWER(actor_name) LIKE $${idx} OR LOWER(COALESCE(reason, '')) LIKE $${idx} OR LOWER(entity_type) LIKE $${idx} OR LOWER(action) LIKE $${idx})`
      );
      args.push(q);
      idx++;
    }

    const whereSql = where.join(" AND ");
    const countRes = await pool.query<{ cnt: number }>(
      `SELECT COUNT(*)::int AS cnt FROM audit_logs WHERE ${whereSql}`,
      args
    );
    const rowsRes = await pool.query<{
      id: string;
      organization_id: string;
      actor_id: string | null;
      actor_name: string;
      actor_role: string;
      action: string;
      entity_type: string;
      entity_id: string | null;
      before_json: unknown;
      after_json: unknown;
      reason: string | null;
      timestamp: unknown;
    }>(
      `SELECT * FROM audit_logs WHERE ${whereSql} ORDER BY timestamp DESC LIMIT $${idx} OFFSET $${idx + 1}`,
      [...args, pageSize, (page - 1) * pageSize]
    );

    return {
      items: rowsRes.rows.map((r) => ({
        id: r.id,
        organizationId: r.organization_id,
        actorId: r.actor_id,
        actorName: r.actor_name,
        actorRole: r.actor_role,
        action: r.action,
        entityType: r.entity_type,
        entityId: r.entity_id,
        beforeJson:
          r.before_json === null || r.before_json === undefined
            ? null
            : typeof r.before_json === "string"
            ? r.before_json
            : JSON.stringify(r.before_json),
        afterJson:
          r.after_json === null || r.after_json === undefined
            ? null
            : typeof r.after_json === "string"
            ? r.after_json
            : JSON.stringify(r.after_json),
        reason: r.reason,
        timestamp: toIsoString(r.timestamp),
      })),
      total: toNum(countRes.rows[0]?.cnt),
      page,
      pageSize,
    };
  }

  async recordAuditEvent(
    actor: SessionUser,
    action: string,
    entityType: string,
    entityId: string | null,
    beforeData: unknown,
    afterData: unknown,
    reason?: string | null
  ): Promise<void> {
    const pool = await ensurePostgresReady();
    const client = await pool.connect();
    try {
      await this.insertAudit(client, actor, action, entityType, entityId, beforeData, afterData, reason);
    } finally {
      client.release();
    }
  }

  // ---------------- EXPORTS & BACKUPS & RESTORE ----------------
  async getAllExportDataset(
    orgId: string,
    filters?: {
      vendorId?: string;
      categoryId?: string;
      paymentStatus?: "unpaid" | "partial" | "paid" | "all";
      status?: "posted" | "voided" | "all";
      method?: Payment["method"] | "all";
      search?: string;
      dateFrom?: string;
      dateTo?: string;
    }
  ) {
    const pool = await ensurePostgresReady();
    const client = await pool.connect();
    try {
      const organization = await this.getOrganization(orgId);
      const categories = await this.listCategories(orgId, true);
      const vendorsRes = await this.listVendors(orgId, { page: 1, pageSize: 100000 });
      const vendors =
        filters?.vendorId && filters.vendorId !== "all"
          ? vendorsRes.items.filter((v) => v.id === filters.vendorId)
          : vendorsRes.items;

      const obRes = await client.query<{
        id: string;
        organization_id: string;
        vendor_id: string;
        amount_paisa: number;
        balance_type: BalanceType;
        effective_date: string;
        note: string | null;
        is_demo: boolean;
        entered_by: string | null;
        entered_by_name: string | null;
        created_at: unknown;
        updated_at: unknown;
      }>(
        `SELECT ob.*, p.name AS entered_by_name
         FROM opening_balances ob
         LEFT JOIN profiles p ON p.id = ob.entered_by
         WHERE ob.organization_id = $1${
           filters?.vendorId && filters.vendorId !== "all" && isUuid(filters.vendorId)
             ? " AND ob.vendor_id = $2"
             : ""
         }`,
        filters?.vendorId && filters.vendorId !== "all" && isUuid(filters.vendorId)
          ? [orgId, filters.vendorId]
          : [orgId]
      );

      const openingBalances: OpeningBalance[] = obRes.rows.map((row) => ({
        id: row.id,
        organizationId: row.organization_id,
        vendorId: row.vendor_id,
        amountPaisa: toNum(row.amount_paisa),
        balanceType: row.balance_type,
        effectiveDate: toDateStr(row.effective_date),
        note: row.note,
        isDemo: Boolean(row.is_demo),
        enteredBy: row.entered_by,
        enteredByName: row.entered_by_name,
        createdAt: toIsoString(row.created_at),
        updatedAt: toIsoString(row.updated_at),
      }));

      // Bills honoring full filter set
      const billWhere: string[] = ["b.organization_id = $1"];
      const billArgs: unknown[] = [orgId];
      let bIdx = 2;
      if (filters?.vendorId && filters.vendorId !== "all" && isUuid(filters.vendorId)) {
        billWhere.push(`b.vendor_id = $${bIdx++}`);
        billArgs.push(filters.vendorId);
      }
      if (filters?.status && filters.status !== "all") {
        billWhere.push(`b.status = $${bIdx++}`);
        billArgs.push(filters.status);
      }
      if (filters?.dateFrom) {
        billWhere.push(`b.bill_date >= $${bIdx++}`);
        billArgs.push(filters.dateFrom);
      }
      if (filters?.dateTo) {
        billWhere.push(`b.bill_date <= $${bIdx++}`);
        billArgs.push(filters.dateTo);
      }
      if (filters?.categoryId && filters.categoryId !== "all" && isUuid(filters.categoryId)) {
        billWhere.push(
          `(b.primary_category_id = $${bIdx} OR EXISTS (SELECT 1 FROM purchase_items pi WHERE pi.bill_id = b.id AND pi.category_id = $${bIdx}))`
        );
        billArgs.push(filters.categoryId);
        bIdx++;
      }
      if (filters?.search && filters.search.trim().length > 0) {
        const q = `%${filters.search.trim().toLowerCase()}%`;
        billWhere.push(
          `(LOWER(b.internal_ref) LIKE $${bIdx} OR LOWER(COALESCE(b.vendor_bill_number, '')) LIKE $${bIdx} OR LOWER(v.name) LIKE $${bIdx} OR LOWER(COALESCE(b.notes, '')) LIKE $${bIdx})`
        );
        billArgs.push(q);
        bIdx++;
      }
      const allocatedSub = `COALESCE((SELECT SUM(pa.allocated_paisa) FROM payment_allocations pa WHERE pa.purchase_bill_id = b.id AND pa.status = 'active'), 0)`;
      if (filters?.paymentStatus === "unpaid") {
        billWhere.push(`b.status = 'posted' AND ${allocatedSub} = 0`);
      } else if (filters?.paymentStatus === "partial") {
        billWhere.push(`b.status = 'posted' AND ${allocatedSub} > 0 AND ${allocatedSub} < b.total_paisa`);
      } else if (filters?.paymentStatus === "paid") {
        billWhere.push(`b.status = 'posted' AND ${allocatedSub} >= b.total_paisa`);
      }

      const rawBillsRes = await client.query(
        `SELECT b.*, v.name AS vendor_name, po.po_number, att.file_name AS attachment_file_name,
                p.name AS entered_by_name, ${allocatedSub} AS allocated_paisa
         FROM purchase_bills b
         JOIN vendors v ON v.id = b.vendor_id
         LEFT JOIN purchase_orders po ON po.id = b.po_id
         LEFT JOIN attachments att ON att.id = b.attachment_id
         LEFT JOIN profiles p ON p.id = b.entered_by
         WHERE ${billWhere.join(" AND ")}
         ORDER BY b.bill_date DESC, b.created_at DESC`,
        billArgs
      );
      const billsWithItems = await this.hydrateBills(client, orgId, rawBillsRes.rows, true);

      const items = billsWithItems.flatMap((b) =>
        (b.items ?? []).map((it) => ({
          ...it,
          billInternalRef: b.internalRef,
          vendorName: b.vendorName ?? "",
        }))
      );

      const paymentsRes = await this.listPayments(orgId, {
        vendorId: filters?.vendorId,
        method: filters?.method,
        status: filters?.status,
        search: filters?.search,
        dateFrom: filters?.dateFrom,
        dateTo: filters?.dateTo,
        page: 1,
        pageSize: 100000,
      });

      const allocations = paymentsRes.items.flatMap((p) =>
        (p.allocations ?? []).map((a) => ({
          ...a,
          voucherNumber: p.voucherNumber,
          vendorName: p.vendorName ?? "",
        }))
      );

      const ledgerEntries: (LedgerEntry & { vendorName: string })[] = [];
      for (const v of vendors) {
        const ledger = await this.getVendorLedger(orgId, v.id, filters?.dateFrom, filters?.dateTo);
        for (const e of ledger.entries) {
          ledgerEntries.push({ ...e, vendorName: v.name });
        }
      }

      return {
        organization,
        categories,
        vendors,
        openingBalances,
        bills: billsWithItems,
        items,
        payments: paymentsRes.items,
        allocations,
        ledgerEntries,
      };
    } finally {
      client.release();
    }
  }

  async listBackups(orgId: string): Promise<BackupRecord[]> {
    const pool = await ensurePostgresReady();
    const res = await pool.query<{
      id: string;
      organization_id: string;
      backup_type: BackupRecord["backupType"];
      status: BackupRecord["status"];
      file_path: string | null;
      size_bytes: number;
      record_counts_json: unknown;
      created_by: string | null;
      created_by_name: string;
      note: string | null;
      is_simulated: boolean;
      created_at: unknown;
    }>(`SELECT * FROM backup_records WHERE organization_id = $1 ORDER BY created_at DESC LIMIT 50`, [
      orgId,
    ]);
    return res.rows.map((r) => ({
      id: r.id,
      organizationId: r.organization_id,
      backupType: r.backup_type,
      status: r.status,
      filePath: r.file_path,
      sizeBytes: toNum(r.size_bytes),
      recordCountsJson:
        r.record_counts_json === null || r.record_counts_json === undefined
          ? null
          : typeof r.record_counts_json === "string"
          ? r.record_counts_json
          : JSON.stringify(r.record_counts_json),
      createdBy: r.created_by,
      createdByName: r.created_by_name,
      note: r.note,
      isSimulated: Boolean(r.is_simulated),
      createdAt: toIsoString(r.created_at),
    }));
  }

  async createBackup(actor: SessionUser, note?: string): Promise<BackupRecord> {
    assertAdmin(actor);
    const pool = await ensurePostgresReady();
    const client = await pool.connect();
    try {
      const orgId = actor.organizationId;
      const [
        orgRes,
        catsRes,
        vendorsRes,
        vclRes,
        obRes,
        poRes,
        poItemRes,
        poRecRes,
        poRecItemRes,
        attRes,
        attBlobRes,
        billsRes,
        itemsRes,
        payRes,
        allocRes,
        ledgerRes,
        auditRes,
      ] = await Promise.all([
        client.query(`SELECT * FROM organizations WHERE id = $1`, [orgId]),
        client.query(`SELECT * FROM vendor_categories WHERE organization_id = $1`, [orgId]),
        client.query(`SELECT * FROM vendors WHERE organization_id = $1`, [orgId]),
        client.query(
          `SELECT vcl.* FROM vendor_category_links vcl JOIN vendors v ON v.id = vcl.vendor_id WHERE v.organization_id = $1`,
          [orgId]
        ),
        client.query(`SELECT * FROM opening_balances WHERE organization_id = $1`, [orgId]),
        client.query(`SELECT * FROM purchase_orders WHERE organization_id = $1`, [orgId]),
        client.query(
          `SELECT poi.* FROM purchase_order_items poi JOIN purchase_orders po ON po.id = poi.po_id WHERE po.organization_id = $1`,
          [orgId]
        ),
        client.query(`SELECT * FROM purchase_order_receipts WHERE organization_id = $1`, [orgId]),
        client.query(
          `SELECT pri.* FROM purchase_order_receipt_items pri JOIN purchase_order_receipts por ON por.id = pri.receipt_id WHERE por.organization_id = $1`,
          [orgId]
        ),
        client.query(`SELECT * FROM attachments WHERE organization_id = $1`, [orgId]),
        client.query(
          `SELECT ab.attachment_id, ab.content FROM attachment_blobs ab JOIN attachments a ON a.id = ab.attachment_id WHERE a.organization_id = $1`,
          [orgId]
        ),
        client.query(`SELECT * FROM purchase_bills WHERE organization_id = $1`, [orgId]),
        client.query(
          `SELECT pi.* FROM purchase_items pi JOIN purchase_bills pb ON pb.id = pi.bill_id WHERE pb.organization_id = $1`,
          [orgId]
        ),
        client.query(`SELECT * FROM payments WHERE organization_id = $1`, [orgId]),
        client.query(`SELECT * FROM payment_allocations WHERE organization_id = $1`, [orgId]),
        client.query(`SELECT * FROM ledger_entries WHERE organization_id = $1`, [orgId]),
        client.query(`SELECT * FROM audit_logs WHERE organization_id = $1`, [orgId]),
      ]);

      const counts = {
        vendors: vendorsRes.rows.length,
        bills: billsRes.rows.length,
        payments: payRes.rows.length,
        purchaseOrders: poRes.rows.length,
        attachments: attRes.rows.length,
      };

      const zip = new JSZip();
      const snapshotPayload = {
        schemaVersion: "postgres_v1",
        organizationId: orgId,
        createdAt: new Date().toISOString(),
        tables: {
          organizations: orgRes.rows,
          vendor_categories: catsRes.rows,
          vendors: vendorsRes.rows,
          vendor_category_links: vclRes.rows,
          opening_balances: obRes.rows,
          purchase_orders: poRes.rows,
          purchase_order_items: poItemRes.rows,
          purchase_order_receipts: poRecRes.rows,
          purchase_order_receipt_items: poRecItemRes.rows,
          attachments: attRes.rows,
          purchase_bills: billsRes.rows,
          purchase_items: itemsRes.rows,
          payments: payRes.rows,
          payment_allocations: allocRes.rows,
          ledger_entries: ledgerRes.rows,
          audit_logs: auditRes.rows,
        },
      };

      zip.file("backup-data.json", JSON.stringify(snapshotPayload, null, 2));
      const blobsFolder = zip.folder("attachment-blobs");
      for (const ab of attBlobRes.rows as Array<{ attachment_id: string; content: Buffer }>) {
        blobsFolder?.file(ab.attachment_id, ab.content);
      }
      zip.file(
        "manifest.json",
        JSON.stringify(
          {
            createdAt: snapshotPayload.createdAt,
            organizationId: orgId,
            createdBy: actor.name,
            mode: "postgres_full_snapshot",
            counts,
          },
          null,
          2
        )
      );

      const archiveBuf = await zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
      const id = crypto.randomUUID();
      const stamp = new Date().toISOString().replace(/[:.]/g, "-");
      const fileName = `rcg-backup-${stamp}.zip`;
      const finalNote = note?.trim() || "Manual PostgreSQL full snapshot + attachments archive";

      const ins = await client.query<{ created_at: unknown }>(
        `INSERT INTO backup_records (id, organization_id, backup_type, status, file_path, size_bytes, record_counts_json, created_by, created_by_name, note, is_simulated, created_at)
         VALUES ($1, $2, 'local_snapshot', 'success', $3, $4, $5::jsonb, $6, $7, $8, FALSE, NOW())
         RETURNING created_at`,
        [id, orgId, fileName, archiveBuf.length, JSON.stringify(counts), actor.id, actor.name, finalNote]
      );
      await client.query(`INSERT INTO backup_blobs (backup_id, content, created_at) VALUES ($1, $2, NOW())`, [
        id,
        archiveBuf,
      ]);

      await this.insertAudit(
        client,
        actor,
        "backup",
        "backup_record",
        id,
        null,
        { fileName, sizeBytes: archiveBuf.length, counts },
        note || "Created PostgreSQL full backup snapshot"
      );

      return {
        id,
        organizationId: orgId,
        backupType: "local_snapshot",
        status: "success",
        filePath: fileName,
        sizeBytes: archiveBuf.length,
        recordCountsJson: JSON.stringify(counts),
        createdBy: actor.id,
        createdByName: actor.name,
        note: finalNote,
        isSimulated: false,
        createdAt: toIsoString(ins.rows[0]?.created_at),
      };
    } finally {
      client.release();
    }
  }

  async getBackupRecord(orgId: string, backupId: string): Promise<BackupRecord | null> {
    if (!isUuid(backupId) || !isUuid(orgId)) return null;
    const list = await this.listBackups(orgId);
    return list.find((b) => b.id === backupId) ?? null;
  }

  async getBackupBlob(orgId: string, backupId: string): Promise<Buffer | null> {
    if (!isUuid(backupId) || !isUuid(orgId)) return null;
    const pool = await ensurePostgresReady();
    const res = await pool.query<{ content: Buffer }>(
      `SELECT bb.content
       FROM backup_blobs bb
       JOIN backup_records br ON br.id = bb.backup_id
       WHERE bb.backup_id = $1 AND br.organization_id = $2`,
      [backupId, orgId]
    );
    return res.rows[0]?.content ?? null;
  }

  async restoreBackup(actor: SessionUser, backupId: string, reason: string): Promise<BackupRecord> {
    assertAdmin(actor);
    if (!isUuid(backupId)) throw new Error("Backup record not found");
    const record = await this.getBackupRecord(actor.organizationId, backupId);
    if (!record) throw new Error("Backup record not found");
    const archiveBuf = await this.getBackupBlob(actor.organizationId, backupId);
    if (!archiveBuf) throw new Error("Backup archive payload is missing in storage");

    const zipData = await JSZip.loadAsync(archiveBuf);
    const dataFile = zipData.file("backup-data.json");
    if (!dataFile) {
      throw new Error("Invalid backup archive: missing backup-data.json payload");
    }
    const parsed = JSON.parse(await dataFile.async("string")) as {
      schemaVersion?: string;
      organizationId?: string;
      tables?: Record<string, Array<Record<string, unknown>>>;
    };
    if (
      parsed.schemaVersion !== "postgres_v1" ||
      parsed.organizationId !== actor.organizationId ||
      !parsed.tables ||
      !Array.isArray(parsed.tables.vendors)
    ) {
      throw new Error("Backup validation failed: incompatible format or mismatched organization");
    }

    // Create a safety pre-restore snapshot first!
    await this.createBackup(
      actor,
      `Pre-restore automatic safety snapshot before restoring ${record.filePath || backupId}`
    );

    const t = parsed.tables;
    const blobs = new Map<string, Buffer>();
    for (const key of Object.keys(zipData.files)) {
      if (key.startsWith("attachment-blobs/") && !zipData.files[key].dir) {
        const attId = key.replace("attachment-blobs/", "");
        if (isUuid(attId)) {
          blobs.set(attId, await zipData.files[key].async("nodebuffer"));
        }
      }
    }

    await this.withTx(async (client) => {
      const orgId = actor.organizationId;

      // Preserve profiles and backup history; replace business data atomically in FK order
      await client.query(`DELETE FROM ledger_entries WHERE organization_id = $1`, [orgId]);
      await client.query(`DELETE FROM payment_allocations WHERE organization_id = $1`, [orgId]);
      await client.query(`DELETE FROM payments WHERE organization_id = $1`, [orgId]);
      await client.query(
        `DELETE FROM purchase_items WHERE bill_id IN (SELECT id FROM purchase_bills WHERE organization_id = $1)`,
        [orgId]
      );
      await client.query(`DELETE FROM purchase_bills WHERE organization_id = $1`, [orgId]);
      await client.query(
        `DELETE FROM purchase_order_receipt_items WHERE receipt_id IN (SELECT id FROM purchase_order_receipts WHERE organization_id = $1)`,
        [orgId]
      );
      await client.query(`DELETE FROM purchase_order_receipts WHERE organization_id = $1`, [orgId]);
      await client.query(
        `DELETE FROM purchase_order_items WHERE po_id IN (SELECT id FROM purchase_orders WHERE organization_id = $1)`,
        [orgId]
      );
      await client.query(`DELETE FROM purchase_orders WHERE organization_id = $1`, [orgId]);
      await client.query(`DELETE FROM opening_balances WHERE organization_id = $1`, [orgId]);
      await client.query(
        `DELETE FROM vendor_category_links WHERE vendor_id IN (SELECT id FROM vendors WHERE organization_id = $1)`,
        [orgId]
      );
      await client.query(`DELETE FROM vendors WHERE organization_id = $1`, [orgId]);
      await client.query(`DELETE FROM vendor_categories WHERE organization_id = $1`, [orgId]);
      await client.query(`DELETE FROM attachments WHERE organization_id = $1`, [orgId]);

      const orgRow = (t.organizations ?? [])[0];
      if (orgRow?.preferences) {
        await client.query(
          `UPDATE organizations SET preferences = $1::jsonb, updated_at = NOW() WHERE id = $2`,
          [
            typeof orgRow.preferences === "string"
              ? orgRow.preferences
              : JSON.stringify(orgRow.preferences),
            orgId,
          ]
        );
      }

      for (const c of t.vendor_categories ?? []) {
        await client.query(
          `INSERT INTO vendor_categories (id, organization_id, name, slug, active, sort_order, is_demo, created_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
          [c.id, orgId, c.name, c.slug, Boolean(c.active), toNum(c.sort_order), Boolean(c.is_demo), c.created_at]
        );
      }

      for (const a of t.attachments ?? []) {
        await client.query(
          `INSERT INTO attachments (id, organization_id, entity_type, entity_id, storage_path, file_name, mime_type, size_bytes, uploaded_by, created_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
          [a.id, orgId, a.entity_type, a.entity_id, a.storage_path, a.file_name, a.mime_type, toNum(a.size_bytes), a.uploaded_by, a.created_at]
        );
        const blob = blobs.get(String(a.id));
        if (blob) {
          await client.query(
            `INSERT INTO attachment_blobs (attachment_id, content, created_at) VALUES ($1, $2, NOW())`,
            [a.id, blob]
          );
        }
      }

      for (const v of t.vendors ?? []) {
        await client.query(
          `INSERT INTO vendors (id, organization_id, name, phone, company, address, notes, status, is_demo, created_by, created_at, updated_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
          [v.id, orgId, v.name, v.phone, v.company, v.address, v.notes, v.status, Boolean(v.is_demo), v.created_by, v.created_at, v.updated_at]
        );
      }

      for (const vcl of t.vendor_category_links ?? []) {
        await client.query(
          `INSERT INTO vendor_category_links (vendor_id, category_id) VALUES ($1, $2) ON CONFLICT DO NOTHING`,
          [vcl.vendor_id, vcl.category_id]
        );
      }

      for (const ob of t.opening_balances ?? []) {
        await client.query(
          `INSERT INTO opening_balances (id, organization_id, vendor_id, amount_paisa, balance_type, effective_date, note, is_demo, entered_by, created_at, updated_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
          [ob.id, orgId, ob.vendor_id, toNum(ob.amount_paisa), ob.balance_type, toDateStr(ob.effective_date), ob.note, Boolean(ob.is_demo), ob.entered_by, ob.created_at, ob.updated_at]
        );
      }

      for (const po of t.purchase_orders ?? []) {
        await client.query(
          `INSERT INTO purchase_orders (id, organization_id, vendor_id, po_number, order_date, expected_date, status, notes, is_demo, entered_by, created_at, updated_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
          [po.id, orgId, po.vendor_id, po.po_number, toDateStr(po.order_date), po.expected_date ? toDateStr(po.expected_date) : null, po.status, po.notes, Boolean(po.is_demo), po.entered_by, po.created_at, po.updated_at]
        );
      }

      for (const it of t.purchase_order_items ?? []) {
        await client.query(
          `INSERT INTO purchase_order_items (id, po_id, description, category_id, ordered_qty, unit, estimated_rate_paisa)
           VALUES ($1, $2, $3, $4, $5, $6, $7)`,
          [it.id, it.po_id, it.description, it.category_id, toNum(it.ordered_qty), it.unit, toNum(it.estimated_rate_paisa)]
        );
      }

      for (const r of t.purchase_order_receipts ?? []) {
        await client.query(
          `INSERT INTO purchase_order_receipts (id, organization_id, po_id, receipt_number, received_date, reference, notes, over_receipt_approved, over_receipt_reason, entered_by, entered_by_name, created_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
          [r.id, orgId, r.po_id, r.receipt_number, toDateStr(r.received_date), r.reference, r.notes, Boolean(r.over_receipt_approved), r.over_receipt_reason, r.entered_by, r.entered_by_name, r.created_at]
        );
      }

      for (const ri of t.purchase_order_receipt_items ?? []) {
        await client.query(
          `INSERT INTO purchase_order_receipt_items (id, receipt_id, po_item_id, received_qty)
           VALUES ($1, $2, $3, $4)`,
          [ri.id, ri.receipt_id, ri.po_item_id, toNum(ri.received_qty)]
        );
      }

      for (const b of t.purchase_bills ?? []) {
        await client.query(
          `INSERT INTO purchase_bills (id, organization_id, vendor_id, vendor_bill_number, internal_ref, bill_date, received_date, total_paisa, mode, primary_category_id, po_id, status, notes, attachment_id, void_reason, voided_at, voided_by, is_demo, entered_by, created_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20)`,
          [b.id, orgId, b.vendor_id, b.vendor_bill_number, b.internal_ref, toDateStr(b.bill_date), b.received_date ? toDateStr(b.received_date) : null, toNum(b.total_paisa), b.mode, b.primary_category_id, b.po_id, b.status, b.notes, b.attachment_id, b.void_reason, b.voided_at, b.voided_by, Boolean(b.is_demo), b.entered_by, b.created_at]
        );
      }

      for (const pi of t.purchase_items ?? []) {
        await client.query(
          `INSERT INTO purchase_items (id, bill_id, description, category_id, quantity, unit, rate_paisa, line_total_paisa, po_item_id)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
          [pi.id, pi.bill_id, pi.description, pi.category_id, toNum(pi.quantity), pi.unit, toNum(pi.rate_paisa), toNum(pi.line_total_paisa), pi.po_item_id]
        );
      }

      for (const p of t.payments ?? []) {
        await client.query(
          `INSERT INTO payments (id, organization_id, vendor_id, voucher_number, payment_date, amount_paisa, method, reference, notes, attachment_id, status, void_reason, voided_at, voided_by, is_demo, entered_by, created_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17)`,
          [p.id, orgId, p.vendor_id, p.voucher_number, toDateStr(p.payment_date), toNum(p.amount_paisa), p.method, p.reference, p.notes, p.attachment_id, p.status, p.void_reason, p.voided_at, p.voided_by, Boolean(p.is_demo), p.entered_by, p.created_at]
        );
      }

      for (const pa of t.payment_allocations ?? []) {
        await client.query(
          `INSERT INTO payment_allocations (id, organization_id, payment_id, purchase_bill_id, allocated_paisa, status, created_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7)`,
          [pa.id, orgId, pa.payment_id, pa.purchase_bill_id, toNum(pa.allocated_paisa), pa.status, pa.created_at]
        );
      }

      for (const le of t.ledger_entries ?? []) {
        await client.query(
          `INSERT INTO ledger_entries (id, organization_id, vendor_id, entry_type, source_type, source_id, reference_code, debit_paisa, credit_paisa, entry_date, description, entered_by, entered_by_name, is_demo, created_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)`,
          [le.id, orgId, le.vendor_id, le.entry_type, le.source_type, le.source_id, le.reference_code, toNum(le.debit_paisa), toNum(le.credit_paisa), toDateStr(le.entry_date), le.description, le.entered_by, le.entered_by_name, Boolean(le.is_demo), le.created_at]
        );
      }

      await this.insertAudit(
        client,
        actor,
        "restore",
        "backup_record",
        backupId,
        null,
        { restoredFile: record.filePath },
        reason
      );
    });

    const latest = await this.getBackupRecord(actor.organizationId, backupId);
    return latest ?? record;
  }

  async resetDemoData(actor: SessionUser): Promise<void> {
    assertAdmin(actor);
    throw new Error(
      "Reset Demo Data is disabled in persistent PostgreSQL production mode to protect real accounting records. Use Backup & Restore instead."
    );
  }
}

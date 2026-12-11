import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import JSZip from "jszip";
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
  AuthorizationError,
  hashPassword,
  verifyPassword,
} from "@/lib/auth/session";
import { todayDatePK } from "@/lib/format";
import {
  getLocalAttachmentsDir,
  getLocalBackupsDir,
  getLocalDataDir,
  readLocalAttachmentFile,
} from "@/lib/storage/attachments";
import { initializeLocalSqliteSchema } from "@/lib/db/local-schema";
import {
  DEFAULT_ORG_PREFERENCES,
  DEMO_ORG_ID,
  seedDemoDatabase,
} from "@/lib/db/seed-data";
import type {
  AgingReportRow,
  AuditFilterParams,
  BillFilterParams,
  CreateBillInput,
  CreatePOInput,
  CreatePaymentInput,
  CreateVendorInput,
  DataRepository,
  PaginatedResult,
  PaymentFilterParams,
  POFilterParams,
  ReceivePOInput,
  UpdateBillInput,
  UpdatePOInput,
  UpdateVendorInput,
  VendorFilterParams,
} from "@/lib/db/repository";
import type {
  AttachmentRecord,
  AuditLogEntry,
  BackupRecord,
  BalanceType,
  DashboardStats,
  LedgerEntry,
  OpeningBalance,
  Organization,
  OrganizationPreferences,
  Payment,
  PaymentAllocation,
  PurchaseBill,
  PurchaseItem,
  PurchaseOrder,
  PurchaseOrderBillDelivery,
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

let singletonDb: DatabaseSync | null = null;

function getDbFilePath(): string {
  return path.join(getLocalDataDir(), "rcg_khata_demo.sqlite");
}

function getDb(): DatabaseSync {
  if (singletonDb) return singletonDb;
  const dataDir = getLocalDataDir();
  if (!fs.existsSync(dataDir)) {
    fs.mkdirSync(dataDir, { recursive: true });
  }
  const db = new DatabaseSync(getDbFilePath());
  initializeLocalSqliteSchema(db);
  seedDemoDatabase(db, false);
  singletonDb = db;
  return singletonDb;
}

function closeSingletonDb(): void {
  if (singletonDb) {
    try {
      singletonDb.close();
    } catch {
      // ignore
    }
    singletonDb = null;
  }
}

function slugify(name: string): string {
  return name
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

function withTransaction<T>(db: DatabaseSync, fn: () => T): T {
  db.exec("BEGIN IMMEDIATE");
  try {
    const result = fn();
    db.exec("COMMIT");
    return result;
  } catch (err) {
    try {
      db.exec("ROLLBACK");
    } catch {
      // ignore rollback error
    }
    throw err;
  }
}

export class LocalSqliteRepository implements DataRepository {
  getMode(): "local" | "supabase" {
    return "local";
  }

  private getCategoriesMap(db: DatabaseSync, orgId: string): Map<string, VendorCategory> {
    const rows = db
      .prepare(
        `SELECT id, organization_id, name, slug, active, sort_order, is_demo
         FROM vendor_categories WHERE organization_id = ? ORDER BY sort_order ASC, name ASC`
      )
      .all(orgId) as Array<{
      id: string;
      organization_id: string;
      name: string;
      slug: string;
      active: number;
      sort_order: number;
      is_demo: number;
    }>;

    const map = new Map<string, VendorCategory>();
    for (const r of rows) {
      map.set(r.id, {
        id: r.id,
        organizationId: r.organization_id,
        name: r.name,
        slug: r.slug,
        active: Boolean(r.active),
        sortOrder: r.sort_order,
        isDemo: Boolean(r.is_demo),
      });
    }
    return map;
  }

  private insertAudit(
    db: DatabaseSync,
    actor: SessionUser,
    action: string,
    entityType: string,
    entityId: string | null,
    beforeData: unknown,
    afterData: unknown,
    reason?: string | null
  ): void {
    db.prepare(
      `INSERT INTO audit_logs (id, organization_id, actor_id, actor_name, actor_role, action, entity_type, entity_id, before_json, after_json, reason, timestamp)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      crypto.randomUUID(),
      actor.organizationId,
      actor.id,
      actor.name,
      actor.role,
      action,
      entityType,
      entityId,
      beforeData === undefined || beforeData === null ? null : JSON.stringify(beforeData),
      afterData === undefined || afterData === null ? null : JSON.stringify(afterData),
      reason ?? null,
      new Date().toISOString()
    );
  }

  private generateSequenceRef(
    db: DatabaseSync,
    orgId: string,
    table: "purchase_bills" | "payments" | "purchase_orders" | "purchase_order_receipts",
    column: "internal_ref" | "voucher_number" | "po_number" | "receipt_number",
    prefix: string
  ): string {
    const year = todayDatePK().slice(0, 4);
    const pattern = `${prefix}-${year}-%`;
    const rows = db
      .prepare(`SELECT ${column} as ref FROM ${table} WHERE organization_id = ? AND ${column} LIKE ?`)
      .all(orgId, pattern) as Array<{ ref: string }>;

    let maxSeq = 0;
    for (const row of rows) {
      const match = row.ref.match(/(\d+)$/);
      if (match) {
        const n = Number(match[1]);
        if (n > maxSeq) maxSeq = n;
      }
    }
    return `${prefix}-${year}-${String(maxSeq + 1).padStart(4, "0")}`;
  }

  async authenticateLocal(email: string, password: string): Promise<SessionUser | null> {
    const db = getDb();
    const row = db
      .prepare(
        `SELECT id, organization_id, name, email, password_hash, role, active, can_export
         FROM profiles WHERE LOWER(email) = LOWER(?) LIMIT 1`
      )
      .get(email.trim()) as
      | {
          id: string;
          organization_id: string;
          name: string;
          email: string;
          password_hash: string;
          role: UserRole;
          active: number;
          can_export: number;
        }
      | undefined;

    if (!row || !row.active) return null;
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

    this.insertAudit(db, user, "login", "session", user.id, null, { email: user.email }, "User signed in");
    return user;
  }

  async getSessionUserById(userId: string, orgId: string): Promise<SessionUser | null> {
    const db = getDb();
    const row = db
      .prepare(
        `SELECT id, organization_id, name, email, role, active, can_export
         FROM profiles WHERE id = ? AND organization_id = ? LIMIT 1`
      )
      .get(userId, orgId) as
      | {
          id: string;
          organization_id: string;
          name: string;
          email: string;
          role: UserRole;
          active: number;
          can_export: number;
        }
      | undefined;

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
    const db = getDb();
    const rows = db
      .prepare(
        `SELECT id, organization_id, name, email, role, active, can_export, created_at, updated_at
         FROM profiles WHERE organization_id = ? ORDER BY role ASC, name ASC`
      )
      .all(orgId) as Array<{
      id: string;
      organization_id: string;
      name: string;
      email: string;
      role: UserRole;
      active: number;
      can_export: number;
      created_at: string;
      updated_at: string;
    }>;

    return rows.map((r) => ({
      id: r.id,
      organizationId: r.organization_id,
      name: r.name,
      email: r.email,
      role: r.role,
      active: Boolean(r.active),
      canExport: Boolean(r.can_export),
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    }));
  }

  async createUser(
    actor: SessionUser,
    input: { name: string; email: string; role: UserRole; canExport: boolean; password: string }
  ): Promise<UserProfile> {
    assertAdmin(actor);
    const db = getDb();
    return withTransaction(db, () => {
      const existing = db
        .prepare("SELECT id FROM profiles WHERE LOWER(email) = LOWER(?)")
        .get(input.email.trim());
      if (existing) {
        throw new Error("A user with this email already exists");
      }
      const id = crypto.randomUUID();
      const now = new Date().toISOString();
      db.prepare(
        `INSERT INTO profiles (id, organization_id, name, email, password_hash, role, active, can_export, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`
      ).run(
        id,
        actor.organizationId,
        input.name.trim(),
        input.email.trim().toLowerCase(),
        hashPassword(input.password),
        input.role,
        input.canExport ? 1 : 0,
        now,
        now
      );
      const profile: UserProfile = {
        id,
        organizationId: actor.organizationId,
        name: input.name.trim(),
        email: input.email.trim().toLowerCase(),
        role: input.role,
        active: true,
        canExport: input.canExport,
        createdAt: now,
        updatedAt: now,
      };
      this.insertAudit(db, actor, "create", "user", id, null, profile, "Created user account");
      return profile;
    });
  }

  async updateUser(
    actor: SessionUser,
    targetUserId: string,
    input: { role?: UserRole; active?: boolean; canExport?: boolean; name?: string; reason: string }
  ): Promise<UserProfile> {
    assertAdmin(actor);
    const db = getDb();
    return withTransaction(db, () => {
      const existing = db
        .prepare(
          `SELECT id, organization_id, name, email, role, active, can_export, created_at, updated_at
           FROM profiles WHERE id = ? AND organization_id = ?`
        )
        .get(targetUserId, actor.organizationId) as
        | {
            id: string;
            organization_id: string;
            name: string;
            email: string;
            role: UserRole;
            active: number;
            can_export: number;
            created_at: string;
            updated_at: string;
          }
        | undefined;
      if (!existing) throw new Error("User not found");
      if (targetUserId === actor.id && input.active === false) {
        throw new Error("You cannot deactivate your own active Admin account");
      }
      if (targetUserId === actor.id && input.role && input.role !== "admin") {
        throw new Error("You cannot demote your own Admin account");
      }

      const nextName = input.name?.trim() || existing.name;
      const nextRole = input.role ?? existing.role;
      const nextActive = input.active ?? Boolean(existing.active);
      const nextCanExport = input.canExport ?? Boolean(existing.can_export);
      const now = new Date().toISOString();

      db.prepare(
        `UPDATE profiles SET name = ?, role = ?, active = ?, can_export = ?, updated_at = ? WHERE id = ?`
      ).run(nextName, nextRole, nextActive ? 1 : 0, nextCanExport ? 1 : 0, now, targetUserId);

      const before = {
        name: existing.name,
        role: existing.role,
        active: Boolean(existing.active),
        canExport: Boolean(existing.can_export),
      };
      const after: UserProfile = {
        id: existing.id,
        organizationId: existing.organization_id,
        name: nextName,
        email: existing.email,
        role: nextRole,
        active: nextActive,
        canExport: nextCanExport,
        createdAt: existing.created_at,
        updatedAt: now,
      };
      this.insertAudit(db, actor, "permission_change", "user", targetUserId, before, after, input.reason);
      return after;
    });
  }

  async getOrganization(orgId: string): Promise<Organization> {
    const db = getDb();
    const row = db
      .prepare(`SELECT id, name, currency, timezone, preferences_json FROM organizations WHERE id = ?`)
      .get(orgId) as
      | { id: string; name: string; currency: string; timezone: string; preferences_json: string }
      | undefined;

    if (!row) {
      throw new Error("Organization not found");
    }
    return {
      id: row.id,
      name: row.name,
      currency: row.currency,
      timezone: row.timezone,
      preferences: { ...DEFAULT_ORG_PREFERENCES, ...JSON.parse(row.preferences_json) },
    };
  }

  async updateOrganizationPreferences(
    actor: SessionUser,
    preferences: OrganizationPreferences
  ): Promise<Organization> {
    assertAdmin(actor);
    const db = getDb();
    return withTransaction(db, () => {
      const before = db
        .prepare(`SELECT preferences_json FROM organizations WHERE id = ?`)
        .get(actor.organizationId) as { preferences_json: string } | undefined;
      if (!before) throw new Error("Organization not found");
      const now = new Date().toISOString();
      db.prepare(`UPDATE organizations SET preferences_json = ?, updated_at = ? WHERE id = ?`).run(
        JSON.stringify(preferences),
        now,
        actor.organizationId
      );
      this.insertAudit(
        db,
        actor,
        "settings_update",
        "organization",
        actor.organizationId,
        JSON.parse(before.preferences_json),
        preferences,
        "Updated organization accounting preferences"
      );
      return {
        id: actor.organizationId,
        name: "RCG",
        currency: "PKR",
        timezone: "Asia/Karachi",
        preferences,
      };
    });
  }

  async listCategories(orgId: string, includeInactive = false): Promise<VendorCategory[]> {
    const db = getDb();
    const sql = includeInactive
      ? `SELECT id, organization_id, name, slug, active, sort_order, is_demo FROM vendor_categories WHERE organization_id = ? ORDER BY sort_order ASC, name ASC`
      : `SELECT id, organization_id, name, slug, active, sort_order, is_demo FROM vendor_categories WHERE organization_id = ? AND active = 1 ORDER BY sort_order ASC, name ASC`;
    const rows = db.prepare(sql).all(orgId) as Array<{
      id: string;
      organization_id: string;
      name: string;
      slug: string;
      active: number;
      sort_order: number;
      is_demo: number;
    }>;

    return rows.map((r) => ({
      id: r.id,
      organizationId: r.organization_id,
      name: r.name,
      slug: r.slug,
      active: Boolean(r.active),
      sortOrder: r.sort_order,
      isDemo: Boolean(r.is_demo),
    }));
  }

  async createCategory(actor: SessionUser, name: string): Promise<VendorCategory> {
    assertAdmin(actor);
    const db = getDb();
    return withTransaction(db, () => {
      const slug = slugify(name);
      if (!slug) throw new Error("Invalid category name");
      const dup = db
        .prepare(`SELECT id FROM vendor_categories WHERE organization_id = ? AND slug = ?`)
        .get(actor.organizationId, slug);
      if (dup) throw new Error("Category already exists");
      const maxRow = db
        .prepare(`SELECT COALESCE(MAX(sort_order), 0) as m FROM vendor_categories WHERE organization_id = ?`)
        .get(actor.organizationId) as { m: number };
      const id = crypto.randomUUID();
      const now = new Date().toISOString();
      db.prepare(
        `INSERT INTO vendor_categories (id, organization_id, name, slug, active, sort_order, is_demo, created_at)
         VALUES (?, ?, ?, ?, 1, ?, 0, ?)`
      ).run(id, actor.organizationId, name.trim(), slug, maxRow.m + 1, now);
      const cat: VendorCategory = {
        id,
        organizationId: actor.organizationId,
        name: name.trim(),
        slug,
        active: true,
        sortOrder: maxRow.m + 1,
        isDemo: false,
      };
      this.insertAudit(db, actor, "create", "category", id, null, cat, "Added vendor category");
      return cat;
    });
  }

  async toggleCategory(actor: SessionUser, categoryId: string, active: boolean): Promise<VendorCategory> {
    assertAdmin(actor);
    const db = getDb();
    return withTransaction(db, () => {
      const row = db
        .prepare(
          `SELECT id, organization_id, name, slug, active, sort_order, is_demo FROM vendor_categories WHERE id = ? AND organization_id = ?`
        )
        .get(categoryId, actor.organizationId) as
        | {
            id: string;
            organization_id: string;
            name: string;
            slug: string;
            active: number;
            sort_order: number;
            is_demo: number;
          }
        | undefined;
      if (!row) throw new Error("Category not found");
      db.prepare(`UPDATE vendor_categories SET active = ? WHERE id = ?`).run(active ? 1 : 0, categoryId);
      const updated: VendorCategory = {
        id: row.id,
        organizationId: row.organization_id,
        name: row.name,
        slug: row.slug,
        active,
        sortOrder: row.sort_order,
        isDemo: Boolean(row.is_demo),
      };
      this.insertAudit(
        db,
        actor,
        "update",
        "category",
        categoryId,
        { active: Boolean(row.active) },
        { active },
        `Category ${active ? "enabled" : "disabled"}`
      );
      return updated;
    });
  }

  private hydrateVendorSummaries(db: DatabaseSync, orgId: string, vendorRows: Array<{
    id: string;
    organization_id: string;
    name: string;
    phone: string | null;
    company: string | null;
    address: string | null;
    notes: string | null;
    status: "active" | "inactive";
    is_demo: number;
    created_by: string | null;
    created_at: string;
    updated_at: string;
  }>): VendorSummary[] {
    if (vendorRows.length === 0) return [];
    const catMap = this.getCategoriesMap(db, orgId);
    const vendorIds = vendorRows.map((v) => v.id);
    const placeholders = vendorIds.map(() => "?").join(",");

    const linkRows = db
      .prepare(`SELECT vendor_id, category_id FROM vendor_category_links WHERE vendor_id IN (${placeholders})`)
      .all(...vendorIds) as Array<{ vendor_id: string; category_id: string }>;

    const catsByVendor = new Map<string, VendorCategory[]>();
    for (const l of linkRows) {
      const cat = catMap.get(l.category_id);
      if (!cat) continue;
      const arr = catsByVendor.get(l.vendor_id) ?? [];
      arr.push(cat);
      catsByVendor.set(l.vendor_id, arr);
    }

    const obRows = db
      .prepare(`SELECT vendor_id, amount_paisa, balance_type FROM opening_balances WHERE vendor_id IN (${placeholders})`)
      .all(...vendorIds) as Array<{ vendor_id: string; amount_paisa: number; balance_type: BalanceType }>;
    const obMap = new Map<string, number>();
    for (const ob of obRows) {
      obMap.set(ob.vendor_id, signedOpeningBalancePaisa(ob.amount_paisa, ob.balance_type));
    }

    const ledgerAggRows = db
      .prepare(
        `SELECT vendor_id,
                COALESCE(SUM(debit_paisa), 0) as total_debit,
                COALESCE(SUM(credit_paisa), 0) as total_credit,
                MAX(entry_date) as latest_date
         FROM ledger_entries
         WHERE organization_id = ? AND vendor_id IN (${placeholders})
         GROUP BY vendor_id`
      )
      .all(orgId, ...vendorIds) as Array<{
      vendor_id: string;
      total_debit: number;
      total_credit: number;
      latest_date: string | null;
    }>;
    const ledgerAggMap = new Map(ledgerAggRows.map((r) => [r.vendor_id, r]));

    const billRows = db
      .prepare(
        `SELECT b.id, b.vendor_id, b.total_paisa,
                COALESCE((SELECT SUM(pa.allocated_paisa) FROM payment_allocations pa WHERE pa.purchase_bill_id = b.id AND pa.status = 'active'), 0) as allocated_paisa
         FROM purchase_bills b
         WHERE b.organization_id = ? AND b.status = 'posted' AND b.vendor_id IN (${placeholders})`
      )
      .all(orgId, ...vendorIds) as Array<{
      id: string;
      vendor_id: string;
      total_paisa: number;
      allocated_paisa: number;
    }>;

    const purchasesByVendor = new Map<string, number>();
    const unpaidCountByVendor = new Map<string, number>();
    const unpaidTotalByVendor = new Map<string, number>();
    for (const br of billRows) {
      purchasesByVendor.set(br.vendor_id, (purchasesByVendor.get(br.vendor_id) ?? 0) + br.total_paisa);
      const remaining = Math.max(0, br.total_paisa - br.allocated_paisa);
      if (remaining > 0) {
        unpaidCountByVendor.set(br.vendor_id, (unpaidCountByVendor.get(br.vendor_id) ?? 0) + 1);
        unpaidTotalByVendor.set(br.vendor_id, (unpaidTotalByVendor.get(br.vendor_id) ?? 0) + remaining);
      }
    }

    const payAggRows = db
      .prepare(
        `SELECT p.vendor_id,
                COALESCE(SUM(p.amount_paisa), 0) as total_payments
         FROM payments p
         WHERE p.organization_id = ? AND p.status = 'posted' AND p.vendor_id IN (${placeholders})
         GROUP BY p.vendor_id`
      )
      .all(orgId, ...vendorIds) as Array<{ vendor_id: string; total_payments: number }>;
    const paymentsByVendor = new Map(payAggRows.map((r) => [r.vendor_id, r.total_payments]));

    const advRows = db
      .prepare(
        `SELECT p.vendor_id,
                COALESCE(SUM(pa.allocated_paisa), 0) as unallocated_paisa
         FROM payment_allocations pa
         JOIN payments p ON p.id = pa.payment_id
         WHERE p.organization_id = ? AND p.status = 'posted' AND pa.status = 'active'
           AND pa.purchase_bill_id IS NULL AND p.vendor_id IN (${placeholders})
         GROUP BY p.vendor_id`
      )
      .all(orgId, ...vendorIds) as Array<{ vendor_id: string; unallocated_paisa: number }>;
    const advByVendor = new Map(advRows.map((r) => [r.vendor_id, r.unallocated_paisa]));

    return vendorRows.map((v) => {
      const ledgerAgg = ledgerAggMap.get(v.id);
      const currentBalancePaisa = ledgerAgg
        ? ledgerAgg.total_debit - ledgerAgg.total_credit
        : 0;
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
        createdAt: v.created_at,
        updatedAt: v.updated_at,
        categories: catsByVendor.get(v.id) ?? [],
        openingBalancePaisa: obMap.get(v.id) ?? 0,
        totalPurchasesPaisa: purchasesByVendor.get(v.id) ?? 0,
        totalPaymentsPaisa: paymentsByVendor.get(v.id) ?? 0,
        currentBalancePaisa,
        unpaidBillsCount: unpaidCountByVendor.get(v.id) ?? 0,
        unpaidBillsTotalPaisa: unpaidTotalByVendor.get(v.id) ?? 0,
        unallocatedAdvancePaisa: advByVendor.get(v.id) ?? 0,
        latestTransactionDate: ledgerAgg?.latest_date ?? null,
      };
    });
  }

  async listVendors(
    orgId: string,
    params: VendorFilterParams
  ): Promise<PaginatedResult<VendorSummary>> {
    const db = getDb();
    const page = Math.max(1, params.page ?? 1);
    const pageSize = Math.min(200, Math.max(1, params.pageSize ?? 25));

    const where: string[] = ["v.organization_id = ?"];
    const args: (string | number)[] = [orgId];

    if (params.status && params.status !== "all") {
      where.push("v.status = ?");
      args.push(params.status);
    }
    if (params.search && params.search.trim().length > 0) {
      const q = `%${params.search.trim().toLowerCase()}%`;
      where.push(
        "(LOWER(v.name) LIKE ? OR LOWER(COALESCE(v.phone, '')) LIKE ? OR LOWER(COALESCE(v.company, '')) LIKE ?)"
      );
      args.push(q, q, q);
    }
    if (params.categoryId && params.categoryId !== "all") {
      where.push(
        "EXISTS (SELECT 1 FROM vendor_category_links vcl WHERE vcl.vendor_id = v.id AND vcl.category_id = ?)"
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
    const countRow = db
      .prepare(`SELECT COUNT(*) as cnt FROM vendors v WHERE ${whereSql}`)
      .get(...args) as { cnt: number };

    const rows = db
      .prepare(
        `SELECT v.* FROM vendors v
         WHERE ${whereSql}
         ORDER BY v.status ASC, v.name ASC
         LIMIT ? OFFSET ?`
      )
      .all(...args, pageSize, (page - 1) * pageSize) as Array<{
      id: string;
      organization_id: string;
      name: string;
      phone: string | null;
      company: string | null;
      address: string | null;
      notes: string | null;
      status: "active" | "inactive";
      is_demo: number;
      created_by: string | null;
      created_at: string;
      updated_at: string;
    }>;

    return {
      items: this.hydrateVendorSummaries(db, orgId, rows),
      total: countRow.cnt,
      page,
      pageSize,
    };
  }

  async findPotentialDuplicateVendors(
    orgId: string,
    name: string,
    phone?: string | null,
    excludeVendorId?: string
  ): Promise<Vendor[]> {
    const db = getDb();
    const cleanName = name.trim().toLowerCase();
    const cleanPhone = (phone || "").replace(/\D/g, "");
    if (!cleanName && !cleanPhone) return [];

    const all = db
      .prepare(`SELECT * FROM vendors WHERE organization_id = ?`)
      .all(orgId) as Array<{
      id: string;
      organization_id: string;
      name: string;
      phone: string | null;
      company: string | null;
      address: string | null;
      notes: string | null;
      status: "active" | "inactive";
      is_demo: number;
      created_by: string | null;
      created_at: string;
      updated_at: string;
    }>;

    const matches = all.filter((v) => {
      if (excludeVendorId && v.id === excludeVendorId) return false;
      const vName = v.name.trim().toLowerCase();
      const vPhone = (v.phone || "").replace(/\D/g, "");
      const nameMatch =
        cleanName.length >= 3 && (vName === cleanName || vName.includes(cleanName) || cleanName.includes(vName));
      const phoneMatch = cleanPhone.length >= 6 && vPhone.length >= 6 && vPhone === cleanPhone;
      return nameMatch || phoneMatch;
    });

    return this.hydrateVendorSummaries(db, orgId, matches);
  }

  async getVendorSummary(orgId: string, vendorId: string): Promise<VendorSummary | null> {
    const db = getDb();
    const row = db
      .prepare(`SELECT * FROM vendors WHERE id = ? AND organization_id = ?`)
      .get(vendorId, orgId) as
      | {
          id: string;
          organization_id: string;
          name: string;
          phone: string | null;
          company: string | null;
          address: string | null;
          notes: string | null;
          status: "active" | "inactive";
          is_demo: number;
          created_by: string | null;
          created_at: string;
          updated_at: string;
        }
      | undefined;
    if (!row) return null;
    return this.hydrateVendorSummaries(db, orgId, [row])[0] ?? null;
  }

  async getVendorOpeningBalance(orgId: string, vendorId: string): Promise<OpeningBalance | null> {
    const db = getDb();
    const row = db
      .prepare(
        `SELECT ob.*, p.name as entered_by_name
         FROM opening_balances ob
         LEFT JOIN profiles p ON p.id = ob.entered_by
         WHERE ob.organization_id = ? AND ob.vendor_id = ?`
      )
      .get(orgId, vendorId) as
      | {
          id: string;
          organization_id: string;
          vendor_id: string;
          amount_paisa: number;
          balance_type: BalanceType;
          effective_date: string;
          note: string | null;
          is_demo: number;
          entered_by: string | null;
          entered_by_name: string | null;
          created_at: string;
          updated_at: string;
        }
      | undefined;
    if (!row) return null;
    return {
      id: row.id,
      organizationId: row.organization_id,
      vendorId: row.vendor_id,
      amountPaisa: row.amount_paisa,
      balanceType: row.balance_type,
      effectiveDate: row.effective_date,
      note: row.note,
      isDemo: Boolean(row.is_demo),
      enteredBy: row.entered_by,
      enteredByName: row.entered_by_name,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  async createVendor(actor: SessionUser, input: CreateVendorInput): Promise<VendorSummary> {
    const db = getDb();
    const vendorId = withTransaction(db, () => {
      const id = crypto.randomUUID();
      const now = new Date().toISOString();

      db.prepare(
        `INSERT INTO vendors (id, organization_id, name, phone, company, address, notes, status, is_demo, created_by, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)`
      ).run(
        id,
        actor.organizationId,
        input.name.trim(),
        input.phone?.trim() || null,
        input.company?.trim() || null,
        input.address?.trim() || null,
        input.notes?.trim() || null,
        input.status,
        actor.id,
        now,
        now
      );

      const linkStmt = db.prepare(`INSERT INTO vendor_category_links (vendor_id, category_id) VALUES (?, ?)`);
      for (const catId of Array.from(new Set(input.categoryIds))) {
        linkStmt.run(id, catId);
      }

      if (input.openingBalance && input.openingBalance.amountPaisa > 0) {
        const obId = crypto.randomUUID();
        const ob = input.openingBalance;
        db.prepare(
          `INSERT INTO opening_balances (id, organization_id, vendor_id, amount_paisa, balance_type, effective_date, note, is_demo, entered_by, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)`
        ).run(
          obId,
          actor.organizationId,
          id,
          ob.amountPaisa,
          ob.balanceType,
          ob.effectiveDate,
          ob.note?.trim() || null,
          actor.id,
          now,
          now
        );

        db.prepare(
          `INSERT INTO ledger_entries (id, organization_id, vendor_id, entry_type, source_type, source_id, reference_code, debit_paisa, credit_paisa, entry_date, description, entered_by, entered_by_name, is_demo, created_at)
           VALUES (?, ?, ?, 'opening_balance', 'opening_balance', ?, 'OB-INIT', ?, ?, ?, ?, ?, ?, 0, ?)`
        ).run(
          crypto.randomUUID(),
          actor.organizationId,
          id,
          obId,
          ob.balanceType === "payable" ? ob.amountPaisa : 0,
          ob.balanceType === "advance" ? ob.amountPaisa : 0,
          ob.effectiveDate,
          `Opening Balance (${ob.balanceType === "payable" ? "Payable" : "Vendor Advance"})${ob.note ? ` - ${ob.note}` : ""}`,
          actor.id,
          actor.name,
          now
        );
      }

      this.insertAudit(db, actor, "create", "vendor", id, null, input, "Created vendor profile");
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
    const db = getDb();
    withTransaction(db, () => {
      const existing = db
        .prepare(`SELECT * FROM vendors WHERE id = ? AND organization_id = ?`)
        .get(vendorId, actor.organizationId);
      if (!existing) throw new Error("Vendor not found");

      const now = new Date().toISOString();
      db.prepare(
        `UPDATE vendors SET name = ?, phone = ?, company = ?, address = ?, notes = ?, status = ?, updated_at = ?
         WHERE id = ? AND organization_id = ?`
      ).run(
        input.name.trim(),
        input.phone?.trim() || null,
        input.company?.trim() || null,
        input.address?.trim() || null,
        input.notes?.trim() || null,
        input.status,
        now,
        vendorId,
        actor.organizationId
      );

      db.prepare(`DELETE FROM vendor_category_links WHERE vendor_id = ?`).run(vendorId);
      const linkStmt = db.prepare(`INSERT INTO vendor_category_links (vendor_id, category_id) VALUES (?, ?)`);
      for (const catId of Array.from(new Set(input.categoryIds))) {
        linkStmt.run(vendorId, catId);
      }

      this.insertAudit(db, actor, "update", "vendor", vendorId, existing, input, "Updated vendor profile");
    });

    const summary = await this.getVendorSummary(actor.organizationId, vendorId);
    if (!summary) throw new Error("Vendor not found after update");
    return summary;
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
    const db = getDb();
    withTransaction(db, () => {
      const vendor = db
        .prepare(`SELECT id, name FROM vendors WHERE id = ? AND organization_id = ?`)
        .get(input.vendorId, actor.organizationId) as { id: string; name: string } | undefined;
      if (!vendor) throw new Error("Vendor not found");

      const existing = db
        .prepare(`SELECT * FROM opening_balances WHERE organization_id = ? AND vendor_id = ?`)
        .get(actor.organizationId, input.vendorId) as
        | {
            id: string;
            amount_paisa: number;
            balance_type: BalanceType;
            effective_date: string;
            note: string | null;
          }
        | undefined;

      const now = new Date().toISOString();
      if (!existing) {
        const obId = crypto.randomUUID();
        db.prepare(
          `INSERT INTO opening_balances (id, organization_id, vendor_id, amount_paisa, balance_type, effective_date, note, is_demo, entered_by, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)`
        ).run(
          obId,
          actor.organizationId,
          input.vendorId,
          input.amountPaisa,
          input.balanceType,
          input.effectiveDate,
          input.note?.trim() || null,
          actor.id,
          now,
          now
        );

        if (input.amountPaisa > 0) {
          db.prepare(
            `INSERT INTO ledger_entries (id, organization_id, vendor_id, entry_type, source_type, source_id, reference_code, debit_paisa, credit_paisa, entry_date, description, entered_by, entered_by_name, is_demo, created_at)
             VALUES (?, ?, ?, 'opening_balance', 'opening_balance', ?, 'OB-INIT', ?, ?, ?, ?, ?, ?, 0, ?)`
          ).run(
            crypto.randomUUID(),
            actor.organizationId,
            input.vendorId,
            obId,
            input.balanceType === "payable" ? input.amountPaisa : 0,
            input.balanceType === "advance" ? input.amountPaisa : 0,
            input.effectiveDate,
            `Opening Balance (${input.balanceType === "payable" ? "Payable" : "Vendor Advance"})${input.note ? ` - ${input.note}` : ""}`,
            actor.id,
            actor.name,
            now
          );
        }

        this.insertAudit(db, actor, "create", "opening_balance", obId, null, input, input.reason || "Entered opening balance");
      } else {
        // Corrections to existing opening balance append an adjustment entry rather than deleting history!
        const oldSigned = signedOpeningBalancePaisa(existing.amount_paisa, existing.balance_type);
        const newSigned = signedOpeningBalancePaisa(input.amountPaisa, input.balanceType);
        const diff = newSigned - oldSigned;

        db.prepare(
          `UPDATE opening_balances SET amount_paisa = ?, balance_type = ?, effective_date = ?, note = ?, updated_at = ?
           WHERE id = ?`
        ).run(
          input.amountPaisa,
          input.balanceType,
          input.effectiveDate,
          input.note?.trim() || null,
          now,
          existing.id
        );

        if (diff !== 0) {
          db.prepare(
            `INSERT INTO ledger_entries (id, organization_id, vendor_id, entry_type, source_type, source_id, reference_code, debit_paisa, credit_paisa, entry_date, description, entered_by, entered_by_name, is_demo, created_at)
             VALUES (?, ?, ?, 'adjustment', 'opening_balance', ?, 'OB-ADJ', ?, ?, ?, ?, ?, ?, 0, ?)`
          ).run(
            crypto.randomUUID(),
            actor.organizationId,
            input.vendorId,
            existing.id,
            diff > 0 ? diff : 0,
            diff < 0 ? Math.abs(diff) : 0,
            input.effectiveDate,
            `Opening Balance Adjustment: ${input.reason || "Updated opening balance"}${input.note ? ` (${input.note})` : ""}`,
            actor.id,
            actor.name,
            now
          );
        }

        this.insertAudit(
          db,
          actor,
          "update",
          "opening_balance",
          existing.id,
          existing,
          input,
          input.reason || "Adjusted opening balance"
        );
      }
    });

    const ob = await this.getVendorOpeningBalance(actor.organizationId, input.vendorId);
    if (!ob) throw new Error("Opening balance failed to save");
    return ob;
  }

  async listPurchaseOrders(
    orgId: string,
    filterOrVendorId?: string | POFilterParams
  ): Promise<PurchaseOrder[]> {
    const db = getDb();
    const params: POFilterParams =
      typeof filterOrVendorId === "string"
        ? { vendorId: filterOrVendorId }
        : filterOrVendorId ?? {};

    const where: string[] = ["po.organization_id = ?"];
    const args: (string | number)[] = [orgId];

    if (params.vendorId && params.vendorId !== "all") {
      where.push("po.vendor_id = ?");
      args.push(params.vendorId);
    }
    if (params.status && params.status !== "all") {
      where.push("po.status = ?");
      args.push(params.status);
    }
    if (params.search && params.search.trim().length > 0) {
      const q = `%${params.search.trim().toLowerCase()}%`;
      where.push(
        `(LOWER(po.po_number) LIKE ? OR LOWER(v.name) LIKE ? OR LOWER(COALESCE(po.notes, '')) LIKE ? OR EXISTS (SELECT 1 FROM purchase_order_items poi WHERE poi.po_id = po.id AND LOWER(poi.description) LIKE ?))`
      );
      args.push(q, q, q, q);
    }

    const sql = `SELECT po.*, v.name as vendor_name, p.name as entered_by_name
       FROM purchase_orders po
       JOIN vendors v ON v.id = po.vendor_id
       LEFT JOIN profiles p ON p.id = po.entered_by
       WHERE ${where.join(" AND ")}
       ORDER BY po.order_date DESC, po.created_at DESC`;

    const rows = db.prepare(sql).all(...args) as Array<{
      id: string;
      organization_id: string;
      vendor_id: string;
      vendor_name: string;
      po_number: string;
      order_date: string;
      expected_date: string | null;
      status: PurchaseOrder["status"];
      notes: string | null;
      is_demo: number;
      entered_by: string | null;
      entered_by_name: string | null;
      created_at: string;
      updated_at: string;
    }>;

    if (rows.length === 0) return [];
    const poIds = rows.map((r) => r.id);
    const placeholders = poIds.map(() => "?").join(",");
    const catMap = this.getCategoriesMap(db, orgId);

    const itemRows = db
      .prepare(
        `SELECT poi.*,
                (COALESCE((SELECT SUM(pi.quantity)
                          FROM purchase_items pi
                          JOIN purchase_bills pb ON pb.id = pi.bill_id
                          WHERE pi.po_item_id = poi.id AND pb.status = 'posted'), 0)
                 +
                 COALESCE((SELECT SUM(pri.received_qty)
                          FROM purchase_order_receipt_items pri
                          WHERE pri.po_item_id = poi.id), 0)) as received_qty
         FROM purchase_order_items poi
         WHERE poi.po_id IN (${placeholders})`
      )
      .all(...poIds) as Array<{
      id: string;
      po_id: string;
      description: string;
      category_id: string | null;
      ordered_qty: number;
      received_qty: number;
      unit: PurchaseOrderItem["unit"];
      estimated_rate_paisa: number;
    }>;

    const itemsByPo = new Map<string, PurchaseOrderItem[]>();
    for (const it of itemRows) {
      const list = itemsByPo.get(it.po_id) ?? [];
      list.push({
        id: it.id,
        poId: it.po_id,
        description: it.description,
        categoryId: it.category_id,
        categoryName: it.category_id ? catMap.get(it.category_id)?.name ?? null : null,
        orderedQty: it.ordered_qty,
        receivedQty: it.received_qty,
        unit: it.unit,
        estimatedRatePaisa: it.estimated_rate_paisa,
      });
      itemsByPo.set(it.po_id, list);
    }

    return rows.map((r) => ({
      id: r.id,
      organizationId: r.organization_id,
      vendorId: r.vendor_id,
      vendorName: r.vendor_name,
      poNumber: r.po_number,
      orderDate: r.order_date,
      expectedDate: r.expected_date,
      status: r.status,
      notes: r.notes,
      isDemo: Boolean(r.is_demo),
      enteredBy: r.entered_by,
      enteredByName: r.entered_by_name ?? undefined,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
      items: itemsByPo.get(r.id) ?? [],
    }));
  }

  private recalculatePoStatus(db: DatabaseSync, poId: string, now: string): void {
    const poRow = db
      .prepare(`SELECT status FROM purchase_orders WHERE id = ?`)
      .get(poId) as { status: PurchaseOrder["status"] } | undefined;
    if (!poRow || poRow.status === "cancelled") return;

    const poItems = db
      .prepare(
        `SELECT poi.ordered_qty,
                (COALESCE((SELECT SUM(pi.quantity)
                          FROM purchase_items pi
                          JOIN purchase_bills pb ON pb.id = pi.bill_id
                          WHERE pi.po_item_id = poi.id AND pb.status = 'posted'), 0)
                 +
                 COALESCE((SELECT SUM(pri.received_qty)
                          FROM purchase_order_receipt_items pri
                          WHERE pri.po_item_id = poi.id), 0)) as rec_qty
         FROM purchase_order_items poi WHERE poi.po_id = ?`
      )
      .all(poId) as Array<{ ordered_qty: number; rec_qty: number }>;

    if (poItems.length > 0) {
      const allFulfilled = poItems.every((x) => x.rec_qty >= x.ordered_qty);
      const anyReceived = poItems.some((x) => x.rec_qty > 0);
      const nextStatus = allFulfilled ? "fulfilled" : anyReceived ? "partial" : "open";
      db.prepare(`UPDATE purchase_orders SET status = ?, updated_at = ? WHERE id = ?`).run(
        nextStatus,
        now,
        poId
      );
    }
  }

  async getPurchaseOrder(orgId: string, poId: string): Promise<PurchaseOrder | null> {
    const db = getDb();
    const row = db
      .prepare(
        `SELECT po.*, v.name as vendor_name, p.name as entered_by_name
         FROM purchase_orders po
         JOIN vendors v ON v.id = po.vendor_id
         LEFT JOIN profiles p ON p.id = po.entered_by
         WHERE po.id = ? AND po.organization_id = ?`
      )
      .get(poId, orgId) as
      | {
          id: string;
          organization_id: string;
          vendor_id: string;
          vendor_name: string;
          po_number: string;
          order_date: string;
          expected_date: string | null;
          status: PurchaseOrder["status"];
          notes: string | null;
          is_demo: number;
          entered_by: string | null;
          entered_by_name: string | null;
          created_at: string;
          updated_at: string;
        }
      | undefined;

    if (!row) return null;
    const catMap = this.getCategoriesMap(db, orgId);
    const itemRows = db
      .prepare(
        `SELECT poi.*,
                (COALESCE((SELECT SUM(pi.quantity)
                          FROM purchase_items pi
                          JOIN purchase_bills pb ON pb.id = pi.bill_id
                          WHERE pi.po_item_id = poi.id AND pb.status = 'posted'), 0)
                 +
                 COALESCE((SELECT SUM(pri.received_qty)
                          FROM purchase_order_receipt_items pri
                          WHERE pri.po_item_id = poi.id), 0)) as received_qty
         FROM purchase_order_items poi
         WHERE poi.po_id = ?`
      )
      .all(poId) as Array<{
      id: string;
      po_id: string;
      description: string;
      category_id: string | null;
      ordered_qty: number;
      received_qty: number;
      unit: PurchaseOrderItem["unit"];
      estimated_rate_paisa: number;
    }>;

    return {
      id: row.id,
      organizationId: row.organization_id,
      vendorId: row.vendor_id,
      vendorName: row.vendor_name,
      poNumber: row.po_number,
      orderDate: row.order_date,
      expectedDate: row.expected_date,
      status: row.status,
      notes: row.notes,
      isDemo: Boolean(row.is_demo),
      enteredBy: row.entered_by,
      enteredByName: row.entered_by_name ?? undefined,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      items: itemRows.map((it) => ({
        id: it.id,
        poId: it.po_id,
        description: it.description,
        categoryId: it.category_id,
        categoryName: it.category_id ? catMap.get(it.category_id)?.name ?? null : null,
        orderedQty: it.ordered_qty,
        receivedQty: it.received_qty,
        unit: it.unit,
        estimatedRatePaisa: it.estimated_rate_paisa,
      })),
    };
  }

  async getPurchaseOrderDetail(orgId: string, poId: string): Promise<PurchaseOrderDetail | null> {
    const po = await this.getPurchaseOrder(orgId, poId);
    if (!po) return null;
    const db = getDb();

    const receiptRows = db
      .prepare(
        `SELECT * FROM purchase_order_receipts
         WHERE po_id = ? AND organization_id = ?
         ORDER BY received_date DESC, created_at DESC`
      )
      .all(poId, orgId) as Array<{
      id: string;
      organization_id: string;
      po_id: string;
      receipt_number: string;
      received_date: string;
      reference: string | null;
      notes: string | null;
      over_receipt_approved: number;
      over_receipt_reason: string | null;
      entered_by: string | null;
      entered_by_name: string;
      created_at: string;
    }>;

    const receiptItemsByReceipt = new Map<string, PurchaseOrderReceiptItem[]>();
    if (receiptRows.length > 0) {
      const rIds = receiptRows.map((r) => r.id);
      const ph = rIds.map(() => "?").join(",");
      const riRows = db
        .prepare(
          `SELECT pri.id, pri.receipt_id, pri.po_item_id, pri.received_qty,
                  poi.description, poi.unit
           FROM purchase_order_receipt_items pri
           JOIN purchase_order_items poi ON poi.id = pri.po_item_id
           WHERE pri.receipt_id IN (${ph})`
        )
        .all(...rIds) as Array<{
        id: string;
        receipt_id: string;
        po_item_id: string;
        received_qty: number;
        description: string;
        unit: PurchaseOrderItem["unit"];
      }>;
      for (const ri of riRows) {
        const list = receiptItemsByReceipt.get(ri.receipt_id) ?? [];
        list.push({
          id: ri.id,
          receiptId: ri.receipt_id,
          poItemId: ri.po_item_id,
          description: ri.description,
          unit: ri.unit,
          receivedQty: ri.received_qty,
        });
        receiptItemsByReceipt.set(ri.receipt_id, list);
      }
    }

    const receipts: PurchaseOrderReceipt[] = receiptRows.map((r) => ({
      id: r.id,
      organizationId: r.organization_id,
      poId: r.po_id,
      receiptNumber: r.receipt_number,
      receivedDate: r.received_date,
      reference: r.reference,
      notes: r.notes,
      overReceiptApproved: Boolean(r.over_receipt_approved),
      overReceiptReason: r.over_receipt_reason,
      enteredBy: r.entered_by,
      enteredByName: r.entered_by_name,
      createdAt: r.created_at,
      items: receiptItemsByReceipt.get(r.id) ?? [],
    }));

    const poItemIds = (po.items ?? []).map((i) => i.id);
    let billDeliveries: PurchaseOrderBillDelivery[] = [];
    if (poItemIds.length > 0) {
      const ph = poItemIds.map(() => "?").join(",");
      const bdRows = db
        .prepare(
          `SELECT pb.id as bill_id, pb.internal_ref, pb.vendor_bill_number, pb.bill_date, pb.received_date,
                  pi.po_item_id, pi.description, pi.unit, pi.quantity,
                  COALESCE(pr.name, 'System') as entered_by_name
           FROM purchase_items pi
           JOIN purchase_bills pb ON pb.id = pi.bill_id
           LEFT JOIN profiles pr ON pr.id = pb.entered_by
           WHERE pb.organization_id = ? AND pb.status = 'posted' AND pi.po_item_id IN (${ph})
           ORDER BY COALESCE(pb.received_date, pb.bill_date) DESC, pb.created_at DESC`
        )
        .all(orgId, ...poItemIds) as Array<{
        bill_id: string;
        internal_ref: string;
        vendor_bill_number: string | null;
        bill_date: string;
        received_date: string | null;
        po_item_id: string;
        description: string;
        unit: PurchaseOrderItem["unit"];
        quantity: number;
        entered_by_name: string;
      }>;
      billDeliveries = bdRows.map((b) => ({
        billId: b.bill_id,
        internalRef: b.internal_ref,
        vendorBillNumber: b.vendor_bill_number,
        billDate: b.bill_date,
        receivedDate: b.received_date,
        poItemId: b.po_item_id,
        description: b.description,
        unit: b.unit,
        quantity: b.quantity,
        enteredByName: b.entered_by_name,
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
    const db = getDb();
    const poId = withTransaction(db, () => {
      const vendor = db
        .prepare(`SELECT id FROM vendors WHERE id = ? AND organization_id = ?`)
        .get(input.vendorId, actor.organizationId);
      if (!vendor) throw new Error("Vendor not found");

      const id = crypto.randomUUID();
      const poNumber =
        input.poNumber?.trim() ||
        this.generateSequenceRef(db, actor.organizationId, "purchase_orders", "po_number", "PO");
      const now = new Date().toISOString();

      db.prepare(
        `INSERT INTO purchase_orders (id, organization_id, vendor_id, po_number, order_date, expected_date, status, notes, is_demo, entered_by, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, 'open', ?, 0, ?, ?, ?)`
      ).run(
        id,
        actor.organizationId,
        input.vendorId,
        poNumber,
        input.orderDate,
        input.expectedDate || null,
        input.notes?.trim() || null,
        actor.id,
        now,
        now
      );

      const itemStmt = db.prepare(
        `INSERT INTO purchase_order_items (id, po_id, description, category_id, ordered_qty, unit, estimated_rate_paisa)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      );
      for (const it of input.items) {
        itemStmt.run(
          crypto.randomUUID(),
          id,
          it.description.trim(),
          it.categoryId || null,
          it.orderedQty,
          it.unit,
          it.estimatedRatePaisa
        );
      }

      this.insertAudit(db, actor, "create", "purchase_order", id, null, { poNumber, ...input }, "Created PO");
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
    const db = getDb();
    withTransaction(db, () => {
      const existing = db
        .prepare(`SELECT * FROM purchase_orders WHERE id = ? AND organization_id = ?`)
        .get(poId, actor.organizationId) as
        | {
            id: string;
            po_number: string;
            order_date: string;
            expected_date: string | null;
            status: PurchaseOrder["status"];
            notes: string | null;
          }
        | undefined;
      if (!existing) throw new Error("Purchase Order not found");
      if (existing.status === "cancelled") {
        throw new Error("Cancelled Purchase Orders cannot be edited");
      }

      const oldItems = db
        .prepare(
          `SELECT poi.*,
                  (COALESCE((SELECT SUM(pi.quantity) FROM purchase_items pi JOIN purchase_bills pb ON pb.id = pi.bill_id WHERE pi.po_item_id = poi.id AND pb.status = 'posted'), 0)
                   +
                   COALESCE((SELECT SUM(pri.received_qty) FROM purchase_order_receipt_items pri WHERE pri.po_item_id = poi.id), 0)) as received_qty
           FROM purchase_order_items poi WHERE poi.po_id = ?`
        )
        .all(poId) as Array<{
        id: string;
        description: string;
        category_id: string | null;
        ordered_qty: number;
        received_qty: number;
        unit: PurchaseOrderItem["unit"];
        estimated_rate_paisa: number;
      }>;
      const oldItemMap = new Map(oldItems.map((x) => [x.id, x]));
      const incomingIds = new Set(input.items.map((x) => x.id).filter(Boolean) as string[]);

      for (const old of oldItems) {
        if (!incomingIds.has(old.id) && old.received_qty > 0) {
          throw new Error(
            `Cannot remove "${old.description}" because ${old.received_qty} ${old.unit} has already been received.`
          );
        }
      }

      for (const it of input.items) {
        if (it.id) {
          const old = oldItemMap.get(it.id);
          if (old && it.orderedQty < old.received_qty) {
            throw new Error(
              `Ordered quantity for "${it.description}" cannot be less than already received (${old.received_qty} ${old.unit}).`
            );
          }
        }
      }

      const now = new Date().toISOString();
      db.prepare(
        `UPDATE purchase_orders SET order_date = ?, expected_date = ?, notes = ?, updated_at = ?
         WHERE id = ? AND organization_id = ?`
      ).run(
        input.orderDate,
        input.expectedDate || null,
        input.notes?.trim() || null,
        now,
        poId,
        actor.organizationId
      );

      // Delete only removed items (which have 0 receipts)
      for (const old of oldItems) {
        if (!incomingIds.has(old.id)) {
          db.prepare(`DELETE FROM purchase_order_items WHERE id = ?`).run(old.id);
        }
      }

      const updateItemStmt = db.prepare(
        `UPDATE purchase_order_items SET description = ?, category_id = ?, ordered_qty = ?, unit = ?, estimated_rate_paisa = ?
         WHERE id = ? AND po_id = ?`
      );
      const insertItemStmt = db.prepare(
        `INSERT INTO purchase_order_items (id, po_id, description, category_id, ordered_qty, unit, estimated_rate_paisa)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      );

      for (const it of input.items) {
        if (it.id && oldItemMap.has(it.id)) {
          updateItemStmt.run(
            it.description.trim(),
            it.categoryId || null,
            it.orderedQty,
            it.unit,
            it.estimatedRatePaisa,
            it.id,
            poId
          );
        } else {
          insertItemStmt.run(
            crypto.randomUUID(),
            poId,
            it.description.trim(),
            it.categoryId || null,
            it.orderedQty,
            it.unit,
            it.estimatedRatePaisa
          );
        }
      }

      this.recalculatePoStatus(db, poId, now);
      this.insertAudit(
        db,
        actor,
        "update",
        "purchase_order",
        poId,
        { po: existing, items: oldItems },
        input,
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
    const db = getDb();
    const receiptId = withTransaction(db, () => {
      const po = db
        .prepare(`SELECT id, po_number, status FROM purchase_orders WHERE id = ? AND organization_id = ?`)
        .get(poId, actor.organizationId) as
        | { id: string; po_number: string; status: PurchaseOrder["status"] }
        | undefined;
      if (!po) throw new Error("Purchase Order not found");
      if (po.status === "cancelled") {
        throw new Error("Cannot receive goods against a cancelled Purchase Order");
      }

      const poItems = db
        .prepare(
          `SELECT poi.id, poi.description, poi.ordered_qty, poi.unit,
                  (COALESCE((SELECT SUM(pi.quantity) FROM purchase_items pi JOIN purchase_bills pb ON pb.id = pi.bill_id WHERE pi.po_item_id = poi.id AND pb.status = 'posted'), 0)
                   +
                   COALESCE((SELECT SUM(pri.received_qty) FROM purchase_order_receipt_items pri WHERE pri.po_item_id = poi.id), 0)) as rec_qty
           FROM purchase_order_items poi WHERE poi.po_id = ?`
        )
        .all(poId) as Array<{
        id: string;
        description: string;
        ordered_qty: number;
        unit: PurchaseOrderItem["unit"];
        rec_qty: number;
      }>;
      const itemMap = new Map(poItems.map((i) => [i.id, i]));

      let hasOverReceipt = false;
      for (const reqItem of input.items) {
        const poItem = itemMap.get(reqItem.poItemId);
        if (!poItem) {
          throw new Error("Referenced PO item does not belong to this Purchase Order");
        }
        if (!Number.isFinite(reqItem.receivedQty) || reqItem.receivedQty <= 0) {
          throw new Error("Received quantity must be greater than zero");
        }
        const remaining = Math.max(0, poItem.ordered_qty - poItem.rec_qty);
        if (reqItem.receivedQty > remaining + 1e-6) {
          hasOverReceipt = true;
          if (!input.overReceiptApproved) {
            throw new Error(
              `Cannot receive ${reqItem.receivedQty} ${poItem.unit} of "${poItem.description}" — only ${remaining} ${poItem.unit} remaining. Admin over-receipt approval is required.`
            );
          }
        }
      }

      if (hasOverReceipt && input.overReceiptApproved) {
        assertAdmin(actor);
        if (!input.overReceiptReason || input.overReceiptReason.trim().length < 5) {
          throw new Error("Provide an over-receipt approval reason (min 5 characters)");
        }
      }

      const recId = crypto.randomUUID();
      const receiptNumber = this.generateSequenceRef(
        db,
        actor.organizationId,
        "purchase_order_receipts",
        "receipt_number",
        "GRN"
      );
      const now = new Date().toISOString();

      db.prepare(
        `INSERT INTO purchase_order_receipts (id, organization_id, po_id, receipt_number, received_date, reference, notes, over_receipt_approved, over_receipt_reason, entered_by, entered_by_name, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        recId,
        actor.organizationId,
        poId,
        receiptNumber,
        input.receivedDate,
        input.reference?.trim() || null,
        input.notes?.trim() || null,
        hasOverReceipt && input.overReceiptApproved ? 1 : 0,
        hasOverReceipt && input.overReceiptApproved ? input.overReceiptReason?.trim() || null : null,
        actor.id,
        actor.name,
        now
      );

      const insItem = db.prepare(
        `INSERT INTO purchase_order_receipt_items (id, receipt_id, po_item_id, received_qty)
         VALUES (?, ?, ?, ?)`
      );
      for (const reqItem of input.items) {
        insItem.run(crypto.randomUUID(), recId, reqItem.poItemId, reqItem.receivedQty);
      }

      this.recalculatePoStatus(db, poId, now);
      this.insertAudit(
        db,
        actor,
        "create",
        "purchase_order_receipt",
        recId,
        null,
        { poId, poNumber: po.po_number, receiptNumber, ...input },
        hasOverReceipt && input.overReceiptApproved
          ? `Goods receipt with Admin over-receipt approval: ${input.overReceiptReason}`
          : `Recorded goods receipt ${receiptNumber} for ${po.po_number}`
      );

      return recId;
    });

    const detail = await this.getPurchaseOrderDetail(actor.organizationId, poId);
    if (!detail) throw new Error("Failed to load PO after receiving goods");
    const receipt = detail.receipts.find((r) => r.id === receiptId);
    if (!receipt) throw new Error("Failed to load created receipt");
    return { purchaseOrder: detail, receipt };
  }

  async cancelPurchaseOrder(
    actor: SessionUser,
    poId: string,
    reason: string
  ): Promise<PurchaseOrderDetail> {
    const db = getDb();
    withTransaction(db, () => {
      const po = db
        .prepare(`SELECT * FROM purchase_orders WHERE id = ? AND organization_id = ?`)
        .get(poId, actor.organizationId) as
        | {
            id: string;
            po_number: string;
            status: PurchaseOrder["status"];
            notes: string | null;
          }
        | undefined;
      if (!po) throw new Error("Purchase Order not found");
      if (po.status === "cancelled") throw new Error("Purchase Order is already cancelled");
      if (po.status === "fulfilled") {
        throw new Error("Fulfilled Purchase Orders cannot be cancelled");
      }
      if (po.status === "partial" && actor.role !== "admin") {
        throw new AuthorizationError(
          "Only an Admin can cancel a Purchase Order that already has partial deliveries"
        );
      }

      const now = new Date().toISOString();
      const cancelNote = `${po.notes ? po.notes + " | " : ""}CANCELLED: ${reason.trim()}`;
      db.prepare(
        `UPDATE purchase_orders SET status = 'cancelled', notes = ?, updated_at = ? WHERE id = ? AND organization_id = ?`
      ).run(cancelNote, now, poId, actor.organizationId);

      this.insertAudit(
        db,
        actor,
        "void",
        "purchase_order",
        poId,
        { status: po.status, notes: po.notes },
        { status: "cancelled", notes: cancelNote },
        reason.trim()
      );
    });

    const detail = await this.getPurchaseOrderDetail(actor.organizationId, poId);
    if (!detail) throw new Error("Failed to load cancelled PO");
    return detail;
  }

  private hydrateBills(
    db: DatabaseSync,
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
      allocated_paisa: number;
      mode: "simple" | "itemized";
      primary_category_id: string | null;
      po_id: string | null;
      po_number: string | null;
      status: "posted" | "voided";
      notes: string | null;
      attachment_id: string | null;
      attachment_file_name: string | null;
      void_reason: string | null;
      voided_at: string | null;
      voided_by: string | null;
      is_demo: number;
      entered_by: string | null;
      entered_by_name: string | null;
      created_at: string;
    }>,
    includeItems = false
  ): PurchaseBill[] {
    if (rows.length === 0) return [];
    const catMap = this.getCategoriesMap(db, orgId);
    const itemsByBill = new Map<string, PurchaseItem[]>();

    if (includeItems) {
      const billIds = rows.map((r) => r.id);
      const placeholders = billIds.map(() => "?").join(",");
      const itemRows = db
        .prepare(`SELECT * FROM purchase_items WHERE bill_id IN (${placeholders})`)
        .all(...billIds) as Array<{
        id: string;
        bill_id: string;
        description: string;
        category_id: string;
        quantity: number;
        unit: PurchaseItem["unit"];
        rate_paisa: number;
        line_total_paisa: number;
        po_item_id: string | null;
      }>;

      for (const ir of itemRows) {
        const list = itemsByBill.get(ir.bill_id) ?? [];
        list.push({
          id: ir.id,
          billId: ir.bill_id,
          description: ir.description,
          categoryId: ir.category_id,
          categoryName: catMap.get(ir.category_id)?.name ?? "Other",
          quantity: ir.quantity,
          unit: ir.unit,
          ratePaisa: ir.rate_paisa,
          lineTotalPaisa: ir.line_total_paisa,
          poItemId: ir.po_item_id,
        });
        itemsByBill.set(ir.bill_id, list);
      }
    }

    return rows.map((r) => {
      const allocatedPaisa = r.status === "voided" ? 0 : r.allocated_paisa;
      const remainingPaisa = r.status === "voided" ? 0 : Math.max(0, r.total_paisa - allocatedPaisa);
      return {
        id: r.id,
        organizationId: r.organization_id,
        vendorId: r.vendor_id,
        vendorName: r.vendor_name,
        vendorBillNumber: r.vendor_bill_number,
        internalRef: r.internal_ref,
        billDate: r.bill_date,
        receivedDate: r.received_date,
        totalPaisa: r.total_paisa,
        allocatedPaisa,
        remainingPaisa,
        mode: r.mode,
        primaryCategoryId: r.primary_category_id,
        primaryCategoryName: r.primary_category_id
          ? catMap.get(r.primary_category_id)?.name ?? null
          : null,
        poId: r.po_id,
        poNumber: r.po_number,
        status: r.status,
        notes: r.notes,
        attachmentId: r.attachment_id,
        attachmentFileName: r.attachment_file_name,
        voidReason: r.void_reason,
        voidedAt: r.voided_at,
        voidedBy: r.voided_by,
        isDemo: Boolean(r.is_demo),
        enteredBy: r.entered_by,
        enteredByName: r.entered_by_name ?? undefined,
        createdAt: r.created_at,
        items: includeItems ? itemsByBill.get(r.id) ?? [] : undefined,
      };
    });
  }

  async listBills(orgId: string, params: BillFilterParams): Promise<PaginatedResult<PurchaseBill>> {
    const db = getDb();
    const page = Math.max(1, params.page ?? 1);
    const pageSize = Math.min(200, Math.max(1, params.pageSize ?? 25));

    const where: string[] = ["b.organization_id = ?"];
    const args: (string | number)[] = [orgId];

    if (params.vendorId && params.vendorId !== "all") {
      where.push("b.vendor_id = ?");
      args.push(params.vendorId);
    }
    if (params.status && params.status !== "all") {
      where.push("b.status = ?");
      args.push(params.status);
    }
    if (params.dateFrom) {
      where.push("b.bill_date >= ?");
      args.push(params.dateFrom);
    }
    if (params.dateTo) {
      where.push("b.bill_date <= ?");
      args.push(params.dateTo);
    }
    if (params.categoryId && params.categoryId !== "all") {
      where.push(
        "(b.primary_category_id = ? OR EXISTS (SELECT 1 FROM purchase_items pi WHERE pi.bill_id = b.id AND pi.category_id = ?))"
      );
      args.push(params.categoryId, params.categoryId);
    }
    if (params.search && params.search.trim().length > 0) {
      const q = `%${params.search.trim().toLowerCase()}%`;
      where.push(
        "(LOWER(b.internal_ref) LIKE ? OR LOWER(COALESCE(b.vendor_bill_number, '')) LIKE ? OR LOWER(v.name) LIKE ? OR LOWER(COALESCE(b.notes, '')) LIKE ?)"
      );
      args.push(q, q, q, q);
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
    const countRow = db
      .prepare(
        `SELECT COUNT(*) as cnt
         FROM purchase_bills b
         JOIN vendors v ON v.id = b.vendor_id
         WHERE ${whereSql}`
      )
      .get(...args) as { cnt: number };

    const rows = db
      .prepare(
        `SELECT b.*,
                v.name as vendor_name,
                po.po_number,
                att.file_name as attachment_file_name,
                p.name as entered_by_name,
                ${allocatedSub} as allocated_paisa
         FROM purchase_bills b
         JOIN vendors v ON v.id = b.vendor_id
         LEFT JOIN purchase_orders po ON po.id = b.po_id
         LEFT JOIN attachments att ON att.id = b.attachment_id
         LEFT JOIN profiles p ON p.id = b.entered_by
         WHERE ${whereSql}
         ORDER BY b.bill_date DESC, b.created_at DESC
         LIMIT ? OFFSET ?`
      )
      .all(...args, pageSize, (page - 1) * pageSize) as Parameters<typeof this.hydrateBills>[2];

    return {
      items: this.hydrateBills(db, orgId, rows, false),
      total: countRow.cnt,
      page,
      pageSize,
    };
  }

  async getBill(orgId: string, billId: string): Promise<PurchaseBill | null> {
    const db = getDb();
    const rows = db
      .prepare(
        `SELECT b.*,
                v.name as vendor_name,
                po.po_number,
                att.file_name as attachment_file_name,
                p.name as entered_by_name,
                COALESCE((SELECT SUM(pa.allocated_paisa) FROM payment_allocations pa WHERE pa.purchase_bill_id = b.id AND pa.status = 'active'), 0) as allocated_paisa
         FROM purchase_bills b
         JOIN vendors v ON v.id = b.vendor_id
         LEFT JOIN purchase_orders po ON po.id = b.po_id
         LEFT JOIN attachments att ON att.id = b.attachment_id
         LEFT JOIN profiles p ON p.id = b.entered_by
         WHERE b.id = ? AND b.organization_id = ?`
      )
      .all(billId, orgId) as Parameters<typeof this.hydrateBills>[2];

    if (rows.length === 0) return null;
    return this.hydrateBills(db, orgId, rows, true)[0] ?? null;
  }

  async getUnpaidBillsForVendor(orgId: string, vendorId: string): Promise<PurchaseBill[]> {
    const db = getDb();
    const rows = db
      .prepare(
        `SELECT b.*,
                v.name as vendor_name,
                po.po_number,
                att.file_name as attachment_file_name,
                p.name as entered_by_name,
                COALESCE((SELECT SUM(pa.allocated_paisa) FROM payment_allocations pa WHERE pa.purchase_bill_id = b.id AND pa.status = 'active'), 0) as allocated_paisa
         FROM purchase_bills b
         JOIN vendors v ON v.id = b.vendor_id
         LEFT JOIN purchase_orders po ON po.id = b.po_id
         LEFT JOIN attachments att ON att.id = b.attachment_id
         LEFT JOIN profiles p ON p.id = b.entered_by
         WHERE b.organization_id = ? AND b.vendor_id = ? AND b.status = 'posted'
           AND COALESCE((SELECT SUM(pa.allocated_paisa) FROM payment_allocations pa WHERE pa.purchase_bill_id = b.id AND pa.status = 'active'), 0) < b.total_paisa
         ORDER BY b.bill_date ASC, b.created_at ASC`
      )
      .all(orgId, vendorId) as Parameters<typeof this.hydrateBills>[2];

    return this.hydrateBills(db, orgId, rows, false);
  }

  async createPurchaseBill(actor: SessionUser, input: CreateBillInput): Promise<PurchaseBill> {
    const db = getDb();
    const billId = withTransaction(db, () => {
      const vendor = db
        .prepare(`SELECT id, name FROM vendors WHERE id = ? AND organization_id = ?`)
        .get(input.vendorId, actor.organizationId) as { id: string; name: string } | undefined;
      if (!vendor) throw new Error("Selected vendor not found");

      let computedTotalPaisa = 0;
      let primaryCategoryId = input.primaryCategoryId || null;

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
        if (!input.totalPaisa || input.totalPaisa <= 0) {
          throw new Error("Total bill amount must be greater than zero");
        }
        if (!primaryCategoryId) {
          throw new Error("Primary category is required for simple bills");
        }
        computedTotalPaisa = Math.round(input.totalPaisa);
      } else {
        if (!input.items || input.items.length === 0) {
          throw new Error("Itemized bill requires at least one line item");
        }
        computedTotalPaisa = calculateBillTotalPaisa(
          input.items.map((it) => ({ quantity: it.quantity, ratePaisa: it.ratePaisa }))
        );
        if (computedTotalPaisa <= 0) {
          throw new Error("Itemized bill total must be greater than zero");
        }
        for (const it of input.items) {
          preparedItems.push({
            id: crypto.randomUUID(),
            description: it.description.trim(),
            categoryId: it.categoryId,
            quantity: it.quantity,
            unit: it.unit,
            ratePaisa: Math.round(it.ratePaisa),
            lineTotalPaisa: calculateItemLineTotalPaisa(it.quantity, it.ratePaisa),
            poItemId: it.poItemId || null,
          });
        }
        if (!primaryCategoryId) {
          primaryCategoryId = preparedItems[0].categoryId;
        }
      }

      const id = crypto.randomUUID();
      const internalRef = this.generateSequenceRef(
        db,
        actor.organizationId,
        "purchase_bills",
        "internal_ref",
        "PB"
      );
      const now = new Date().toISOString();

      db.prepare(
        `INSERT INTO purchase_bills (id, organization_id, vendor_id, vendor_bill_number, internal_ref, bill_date, received_date, total_paisa, mode, primary_category_id, po_id, status, notes, attachment_id, is_demo, entered_by, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'posted', ?, ?, 0, ?, ?)`
      ).run(
        id,
        actor.organizationId,
        input.vendorId,
        input.vendorBillNumber?.trim() || null,
        internalRef,
        input.billDate,
        input.receivedDate || null,
        computedTotalPaisa,
        input.mode,
        primaryCategoryId,
        input.poId || null,
        input.notes?.trim() || null,
        input.attachmentId || null,
        actor.id,
        now
      );

      if (preparedItems.length > 0) {
        const itemStmt = db.prepare(
          `INSERT INTO purchase_items (id, bill_id, description, category_id, quantity, unit, rate_paisa, line_total_paisa, po_item_id)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
        );
        for (const it of preparedItems) {
          itemStmt.run(
            it.id,
            id,
            it.description,
            it.categoryId,
            it.quantity,
            it.unit,
            it.ratePaisa,
            it.lineTotalPaisa,
            it.poItemId
          );
        }
      }

      if (input.attachmentId) {
        db.prepare(
          `UPDATE attachments SET entity_type = 'purchase_bill', entity_id = ? WHERE id = ? AND organization_id = ?`
        ).run(id, input.attachmentId, actor.organizationId);
      }

      // Update PO status automatically if linked (without ever blocking bill entry)
      if (input.poId) {
        this.recalculatePoStatus(db, input.poId, now);
      }

      const billDesc = `Purchase Bill ${internalRef}${
        input.vendorBillNumber ? ` (Vendor #${input.vendorBillNumber.trim()})` : ""
      }${input.notes ? ` - ${input.notes.trim()}` : ""}`;

      db.prepare(
        `INSERT INTO ledger_entries (id, organization_id, vendor_id, entry_type, source_type, source_id, reference_code, debit_paisa, credit_paisa, entry_date, description, entered_by, entered_by_name, is_demo, created_at)
         VALUES (?, ?, ?, 'purchase_bill', 'purchase_bill', ?, ?, ?, 0, ?, ?, ?, ?, 0, ?)`
      ).run(
        crypto.randomUUID(),
        actor.organizationId,
        input.vendorId,
        id,
        internalRef,
        computedTotalPaisa,
        input.billDate,
        billDesc,
        actor.id,
        actor.name,
        now
      );

      this.insertAudit(
        db,
        actor,
        "create",
        "purchase_bill",
        id,
        null,
        { internalRef, vendorId: input.vendorId, totalPaisa: computedTotalPaisa, mode: input.mode },
        "Posted purchase bill"
      );

      return id;
    });

    const bill = await this.getBill(actor.organizationId, billId);
    if (!bill) throw new Error("Failed to load created bill");
    return bill;
  }

  async updatePurchaseBill(
    actor: SessionUser,
    billId: string,
    input: UpdateBillInput
  ): Promise<PurchaseBill> {
    const db = getDb();
    withTransaction(db, () => {
      const existing = db
        .prepare(`SELECT * FROM purchase_bills WHERE id = ? AND organization_id = ?`)
        .get(billId, actor.organizationId) as
        | {
            id: string;
            vendor_id: string;
            vendor_bill_number: string | null;
            internal_ref: string;
            bill_date: string;
            received_date: string | null;
            total_paisa: number;
            mode: "simple" | "itemized";
            primary_category_id: string | null;
            po_id: string | null;
            status: "posted" | "voided";
            notes: string | null;
            attachment_id: string | null;
          }
        | undefined;

      if (!existing) throw new Error("Purchase bill not found");
      if (existing.status === "voided") {
        throw new Error("Cannot edit a voided purchase bill");
      }

      const oldItems = db
        .prepare(`SELECT * FROM purchase_items WHERE bill_id = ?`)
        .all(billId) as Array<Record<string, unknown>>;

      let newTotalPaisa = 0;
      let primaryCategoryId = input.primaryCategoryId || null;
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
        if (!input.totalPaisa || input.totalPaisa <= 0) {
          throw new Error("Total bill amount must be greater than zero");
        }
        if (!primaryCategoryId) {
          throw new Error("Primary category is required for simple bills");
        }
        newTotalPaisa = Math.round(input.totalPaisa);
      } else {
        if (!input.items || input.items.length === 0) {
          throw new Error("Itemized bill requires at least one line item");
        }
        newTotalPaisa = calculateBillTotalPaisa(
          input.items.map((it) => ({ quantity: it.quantity, ratePaisa: it.ratePaisa }))
        );
        if (newTotalPaisa <= 0) {
          throw new Error("Itemized bill total must be greater than zero");
        }
        for (const it of input.items) {
          preparedItems.push({
            id: crypto.randomUUID(),
            description: it.description.trim(),
            categoryId: it.categoryId,
            quantity: it.quantity,
            unit: it.unit,
            ratePaisa: Math.round(it.ratePaisa),
            lineTotalPaisa: calculateItemLineTotalPaisa(it.quantity, it.ratePaisa),
            poItemId: it.poItemId || null,
          });
        }
        if (!primaryCategoryId) {
          primaryCategoryId = preparedItems[0].categoryId;
        }
      }

      const activeAllocs = db
        .prepare(
          `SELECT COALESCE(SUM(allocated_paisa), 0) as amt FROM payment_allocations WHERE purchase_bill_id = ? AND status = 'active'`
        )
        .get(billId) as { amt: number };

      if (newTotalPaisa < activeAllocs.amt) {
        throw new Error(
          `New bill total (${(newTotalPaisa / 100).toFixed(
            2
          )}) cannot be less than already allocated payments (${(activeAllocs.amt / 100).toFixed(2)}).`
        );
      }

      const now = new Date().toISOString();
      db.prepare(
        `UPDATE purchase_bills
         SET vendor_bill_number = ?, bill_date = ?, received_date = ?, total_paisa = ?,
             mode = ?, primary_category_id = ?, po_id = ?, notes = ?, attachment_id = ?
         WHERE id = ? AND organization_id = ?`
      ).run(
        input.vendorBillNumber?.trim() || null,
        input.billDate,
        input.receivedDate || null,
        newTotalPaisa,
        input.mode,
        primaryCategoryId,
        input.poId || null,
        input.notes?.trim() || null,
        input.attachmentId !== undefined ? input.attachmentId : existing.attachment_id,
        billId,
        actor.organizationId
      );

      db.prepare(`DELETE FROM purchase_items WHERE bill_id = ?`).run(billId);
      if (preparedItems.length > 0) {
        const itemStmt = db.prepare(
          `INSERT INTO purchase_items (id, bill_id, description, category_id, quantity, unit, rate_paisa, line_total_paisa, po_item_id)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
        );
        for (const it of preparedItems) {
          itemStmt.run(
            it.id,
            billId,
            it.description,
            it.categoryId,
            it.quantity,
            it.unit,
            it.ratePaisa,
            it.lineTotalPaisa,
            it.poItemId
          );
        }
      }

      if (input.attachmentId) {
        db.prepare(
          `UPDATE attachments SET entity_type = 'purchase_bill', entity_id = ? WHERE id = ? AND organization_id = ?`
        ).run(billId, input.attachmentId, actor.organizationId);
      }

      for (const poRef of new Set([existing.po_id, input.poId || null].filter(Boolean) as string[])) {
        this.recalculatePoStatus(db, poRef, now);
      }

      const diff = newTotalPaisa - existing.total_paisa;
      if (diff !== 0) {
        db.prepare(
          `INSERT INTO ledger_entries (id, organization_id, vendor_id, entry_type, source_type, source_id, reference_code, debit_paisa, credit_paisa, entry_date, description, entered_by, entered_by_name, is_demo, created_at)
           VALUES (?, ?, ?, 'adjustment', 'purchase_bill', ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`
        ).run(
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
          now
        );
      }

      this.insertAudit(
        db,
        actor,
        "update",
        "purchase_bill",
        billId,
        { bill: existing, items: oldItems },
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
    const db = getDb();
    withTransaction(db, () => {
      const bill = db
        .prepare(`SELECT * FROM purchase_bills WHERE id = ? AND organization_id = ?`)
        .get(billId, actor.organizationId) as
        | {
            id: string;
            vendor_id: string;
            internal_ref: string;
            total_paisa: number;
            bill_date: string;
            po_id: string | null;
            status: "posted" | "voided";
          }
        | undefined;
      if (!bill) throw new Error("Purchase bill not found");
      if (bill.status === "voided") throw new Error("Purchase bill is already voided");

      const activeAllocs = db
        .prepare(
          `SELECT COALESCE(SUM(allocated_paisa), 0) as amt FROM payment_allocations WHERE purchase_bill_id = ? AND status = 'active'`
        )
        .get(billId) as { amt: number };
      if (activeAllocs.amt > 0) {
        throw new Error(
          "Cannot void a bill that has active payment allocations. Void the linked payment(s) first."
        );
      }

      const now = new Date().toISOString();
      db.prepare(
        `UPDATE purchase_bills SET status = 'voided', void_reason = ?, voided_at = ?, voided_by = ? WHERE id = ?`
      ).run(reason.trim(), now, actor.id, billId);

      if (bill.po_id) {
        this.recalculatePoStatus(db, bill.po_id, now);
      }

      // Append reversal ledger entry (never delete original posted row!)
      db.prepare(
        `INSERT INTO ledger_entries (id, organization_id, vendor_id, entry_type, source_type, source_id, reference_code, debit_paisa, credit_paisa, entry_date, description, entered_by, entered_by_name, is_demo, created_at)
         VALUES (?, ?, ?, 'reversal', 'purchase_bill', ?, ?, 0, ?, ?, ?, ?, ?, 0, ?)`
      ).run(
        crypto.randomUUID(),
        actor.organizationId,
        bill.vendor_id,
        bill.id,
        `${bill.internal_ref}-REV`,
        bill.total_paisa,
        todayDatePK(),
        `VOID / REVERSAL of Bill ${bill.internal_ref} - Reason: ${reason.trim()}`,
        actor.id,
        actor.name,
        now
      );

      this.insertAudit(
        db,
        actor,
        "void",
        "purchase_bill",
        billId,
        { status: "posted", totalPaisa: bill.total_paisa },
        { status: "voided" },
        reason.trim()
      );
    });

    const updated = await this.getBill(actor.organizationId, billId);
    if (!updated) throw new Error("Bill not found after void");
    return updated;
  }

  private hydratePayments(
    db: DatabaseSync,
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
      voided_at: string | null;
      voided_by: string | null;
      is_demo: number;
      entered_by: string | null;
      entered_by_name: string | null;
      created_at: string;
    }>
  ): Payment[] {
    if (rows.length === 0) return [];
    const paymentIds = rows.map((r) => r.id);
    const placeholders = paymentIds.map(() => "?").join(",");

    const allocRows = db
      .prepare(
        `SELECT pa.*, pb.internal_ref as bill_internal_ref, pb.vendor_bill_number, pb.bill_date
         FROM payment_allocations pa
         LEFT JOIN purchase_bills pb ON pb.id = pa.purchase_bill_id
         WHERE pa.payment_id IN (${placeholders})
         ORDER BY pa.created_at ASC`
      )
      .all(...paymentIds) as Array<{
      id: string;
      organization_id: string;
      payment_id: string;
      purchase_bill_id: string | null;
      bill_internal_ref: string | null;
      vendor_bill_number: string | null;
      bill_date: string | null;
      allocated_paisa: number;
      status: "active" | "voided";
      created_at: string;
    }>;

    const allocsByPayment = new Map<string, PaymentAllocation[]>();
    for (const a of allocRows) {
      const list = allocsByPayment.get(a.payment_id) ?? [];
      list.push({
        id: a.id,
        organizationId: a.organization_id,
        paymentId: a.payment_id,
        purchaseBillId: a.purchase_bill_id,
        billInternalRef: a.bill_internal_ref,
        vendorBillNumber: a.vendor_bill_number,
        billDate: a.bill_date,
        allocatedPaisa: a.allocated_paisa,
        status: a.status,
        createdAt: a.created_at,
      });
      allocsByPayment.set(a.payment_id, list);
    }

    return rows.map((r) => {
      const allocs = allocsByPayment.get(r.id) ?? [];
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
        paymentDate: r.payment_date,
        amountPaisa: r.amount_paisa,
        allocatedToBillsPaisa,
        unallocatedAdvancePaisa,
        method: r.method,
        reference: r.reference,
        notes: r.notes,
        attachmentId: r.attachment_id,
        attachmentFileName: r.attachment_file_name,
        status: r.status,
        voidReason: r.void_reason,
        voidedAt: r.voided_at,
        voidedBy: r.voided_by,
        isDemo: Boolean(r.is_demo),
        enteredBy: r.entered_by,
        enteredByName: r.entered_by_name ?? undefined,
        createdAt: r.created_at,
        allocations: allocs,
      };
    });
  }

  async listPayments(orgId: string, params: PaymentFilterParams): Promise<PaginatedResult<Payment>> {
    const db = getDb();
    const page = Math.max(1, params.page ?? 1);
    const pageSize = Math.min(200, Math.max(1, params.pageSize ?? 25));

    const where: string[] = ["pay.organization_id = ?"];
    const args: (string | number)[] = [orgId];

    if (params.vendorId && params.vendorId !== "all") {
      where.push("pay.vendor_id = ?");
      args.push(params.vendorId);
    }
    if (params.method && params.method !== "all") {
      where.push("pay.method = ?");
      args.push(params.method);
    }
    if (params.status && params.status !== "all") {
      where.push("pay.status = ?");
      args.push(params.status);
    }
    if (params.dateFrom) {
      where.push("pay.payment_date >= ?");
      args.push(params.dateFrom);
    }
    if (params.dateTo) {
      where.push("pay.payment_date <= ?");
      args.push(params.dateTo);
    }
    if (params.search && params.search.trim().length > 0) {
      const q = `%${params.search.trim().toLowerCase()}%`;
      where.push(
        "(LOWER(pay.voucher_number) LIKE ? OR LOWER(COALESCE(pay.reference, '')) LIKE ? OR LOWER(v.name) LIKE ? OR LOWER(COALESCE(pay.notes, '')) LIKE ?)"
      );
      args.push(q, q, q, q);
    }

    const whereSql = where.join(" AND ");
    const countRow = db
      .prepare(
        `SELECT COUNT(*) as cnt
         FROM payments pay
         JOIN vendors v ON v.id = pay.vendor_id
         WHERE ${whereSql}`
      )
      .get(...args) as { cnt: number };

    const rows = db
      .prepare(
        `SELECT pay.*, v.name as vendor_name, att.file_name as attachment_file_name, p.name as entered_by_name
         FROM payments pay
         JOIN vendors v ON v.id = pay.vendor_id
         LEFT JOIN attachments att ON att.id = pay.attachment_id
         LEFT JOIN profiles p ON p.id = pay.entered_by
         WHERE ${whereSql}
         ORDER BY pay.payment_date DESC, pay.created_at DESC
         LIMIT ? OFFSET ?`
      )
      .all(...args, pageSize, (page - 1) * pageSize) as Parameters<typeof this.hydratePayments>[1];

    return {
      items: this.hydratePayments(db, rows),
      total: countRow.cnt,
      page,
      pageSize,
    };
  }

  async getPayment(orgId: string, paymentId: string): Promise<Payment | null> {
    const db = getDb();
    const rows = db
      .prepare(
        `SELECT pay.*, v.name as vendor_name, att.file_name as attachment_file_name, p.name as entered_by_name
         FROM payments pay
         JOIN vendors v ON v.id = pay.vendor_id
         LEFT JOIN attachments att ON att.id = pay.attachment_id
         LEFT JOIN profiles p ON p.id = pay.entered_by
         WHERE pay.id = ? AND pay.organization_id = ?`
      )
      .all(paymentId, orgId) as Parameters<typeof this.hydratePayments>[1];
    if (rows.length === 0) return null;
    return this.hydratePayments(db, rows)[0] ?? null;
  }

  async createPayment(actor: SessionUser, input: CreatePaymentInput): Promise<Payment> {
    const db = getDb();
    const paymentId = withTransaction(db, () => {
      const vendor = db
        .prepare(`SELECT id, name FROM vendors WHERE id = ? AND organization_id = ?`)
        .get(input.vendorId, actor.organizationId) as { id: string; name: string } | undefined;
      if (!vendor) throw new Error("Selected vendor not found");

      // Load current unpaid remaining for every referenced bill inside the IMMEDIATE transaction
      const candidates = input.allocations.map((a) => {
        const billRow = db
          .prepare(
            `SELECT b.id, b.vendor_id, b.status, b.total_paisa,
                    COALESCE((SELECT SUM(pa.allocated_paisa) FROM payment_allocations pa WHERE pa.purchase_bill_id = b.id AND pa.status = 'active'), 0) as allocated_paisa
             FROM purchase_bills b
             WHERE b.id = ? AND b.organization_id = ?`
          )
          .get(a.purchaseBillId, actor.organizationId) as
          | {
              id: string;
              vendor_id: string;
              status: "posted" | "voided";
              total_paisa: number;
              allocated_paisa: number;
            }
          | undefined;

        if (!billRow) throw new Error("Referenced purchase bill does not exist");
        if (billRow.vendor_id !== input.vendorId) {
          throw new Error("Allocation bill does not belong to the selected vendor");
        }
        if (billRow.status !== "posted") {
          throw new Error("Cannot allocate payment to a voided purchase bill");
        }
        return {
          purchaseBillId: a.purchaseBillId,
          allocatedPaisa: a.allocatedPaisa,
          billRemainingPaisa: Math.max(0, billRow.total_paisa - billRow.allocated_paisa),
        };
      });

      const validated = validatePaymentAllocations(input.amountPaisa, candidates);

      const id = crypto.randomUUID();
      const voucherNumber = this.generateSequenceRef(
        db,
        actor.organizationId,
        "payments",
        "voucher_number",
        "PV"
      );
      const now = new Date().toISOString();

      db.prepare(
        `INSERT INTO payments (id, organization_id, vendor_id, voucher_number, payment_date, amount_paisa, method, reference, notes, attachment_id, status, is_demo, entered_by, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'posted', 0, ?, ?)`
      ).run(
        id,
        actor.organizationId,
        input.vendorId,
        voucherNumber,
        input.paymentDate,
        Math.round(input.amountPaisa),
        input.method,
        input.reference?.trim() || null,
        input.notes?.trim() || null,
        input.attachmentId || null,
        actor.id,
        now
      );

      const allocStmt = db.prepare(
        `INSERT INTO payment_allocations (id, organization_id, payment_id, purchase_bill_id, allocated_paisa, status, created_at)
         VALUES (?, ?, ?, ?, ?, 'active', ?)`
      );
      for (const alloc of validated.normalizedAllocations) {
        allocStmt.run(
          crypto.randomUUID(),
          actor.organizationId,
          id,
          alloc.purchaseBillId,
          alloc.allocatedPaisa,
          now
        );
      }

      if (validated.unallocatedAdvancePaisa > 0) {
        allocStmt.run(
          crypto.randomUUID(),
          actor.organizationId,
          id,
          null,
          validated.unallocatedAdvancePaisa,
          now
        );
      }

      if (input.attachmentId) {
        db.prepare(
          `UPDATE attachments SET entity_type = 'payment', entity_id = ? WHERE id = ? AND organization_id = ?`
        ).run(id, input.attachmentId, actor.organizationId);
      }

      const advanceLabel =
        validated.unallocatedAdvancePaisa > 0
          ? ` (incl. Rs. ${(validated.unallocatedAdvancePaisa / 100).toLocaleString("en-PK", { minimumFractionDigits: 2 })} Advance)`
          : "";
      const desc = `Payment ${voucherNumber} (${input.method}${
        input.reference ? ` - ${input.reference.trim()}` : ""
      })${advanceLabel}${input.notes ? ` - ${input.notes.trim()}` : ""}`;

      db.prepare(
        `INSERT INTO ledger_entries (id, organization_id, vendor_id, entry_type, source_type, source_id, reference_code, debit_paisa, credit_paisa, entry_date, description, entered_by, entered_by_name, is_demo, created_at)
         VALUES (?, ?, ?, 'payment', 'payment', ?, ?, 0, ?, ?, ?, ?, ?, 0, ?)`
      ).run(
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
        now
      );

      this.insertAudit(
        db,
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
    const db = getDb();
    withTransaction(db, () => {
      const payment = db
        .prepare(`SELECT id, vendor_id, voucher_number, amount_paisa, status FROM payments WHERE id = ? AND organization_id = ?`)
        .get(paymentId, actor.organizationId) as
        | {
            id: string;
            vendor_id: string;
            voucher_number: string;
            amount_paisa: number;
            status: "posted" | "voided";
          }
        | undefined;
      if (!payment) throw new Error("Payment not found");
      if (payment.status === "voided") throw new Error("Cannot update allocations on a voided payment");

      const prevAllocs = db
        .prepare(`SELECT purchase_bill_id, allocated_paisa FROM payment_allocations WHERE payment_id = ? AND status = 'active'`)
        .all(paymentId);

      const candidates = input.allocations.map((a) => {
        const billRow = db
          .prepare(
            `SELECT b.id, b.vendor_id, b.status, b.total_paisa,
                    COALESCE((SELECT SUM(pa.allocated_paisa) FROM payment_allocations pa WHERE pa.purchase_bill_id = b.id AND pa.status = 'active' AND pa.payment_id <> ?), 0) as other_allocated_paisa
             FROM purchase_bills b
             WHERE b.id = ? AND b.organization_id = ?`
          )
          .get(paymentId, a.purchaseBillId, actor.organizationId) as
          | {
              id: string;
              vendor_id: string;
              status: "posted" | "voided";
              total_paisa: number;
              other_allocated_paisa: number;
            }
          | undefined;
        if (!billRow) throw new Error("Referenced purchase bill does not exist");
        if (billRow.vendor_id !== payment.vendor_id) {
          throw new Error("Allocation bill does not belong to this payment's vendor");
        }
        if (billRow.status !== "posted") {
          throw new Error("Cannot allocate payment to a voided purchase bill");
        }
        return {
          purchaseBillId: a.purchaseBillId,
          allocatedPaisa: a.allocatedPaisa,
          billRemainingPaisa: Math.max(0, billRow.total_paisa - billRow.other_allocated_paisa),
        };
      });

      const validated = validatePaymentAllocations(payment.amount_paisa, candidates);
      const now = new Date().toISOString();

      db.prepare(`DELETE FROM payment_allocations WHERE payment_id = ? AND organization_id = ?`).run(
        paymentId,
        actor.organizationId
      );

      const allocStmt = db.prepare(
        `INSERT INTO payment_allocations (id, organization_id, payment_id, purchase_bill_id, allocated_paisa, status, created_at)
         VALUES (?, ?, ?, ?, ?, 'active', ?)`
      );
      for (const alloc of validated.normalizedAllocations) {
        allocStmt.run(crypto.randomUUID(), actor.organizationId, paymentId, alloc.purchaseBillId, alloc.allocatedPaisa, now);
      }
      if (validated.unallocatedAdvancePaisa > 0) {
        allocStmt.run(crypto.randomUUID(), actor.organizationId, paymentId, null, validated.unallocatedAdvancePaisa, now);
      }

      this.insertAudit(
        db,
        actor,
        "update",
        "payment_allocation",
        paymentId,
        { allocations: prevAllocs },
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
    const db = getDb();
    withTransaction(db, () => {
      const payment = db
        .prepare(`SELECT * FROM payments WHERE id = ? AND organization_id = ?`)
        .get(paymentId, actor.organizationId) as
        | {
            id: string;
            vendor_id: string;
            voucher_number: string;
            amount_paisa: number;
            status: "posted" | "voided";
          }
        | undefined;
      if (!payment) throw new Error("Payment not found");
      if (payment.status === "voided") throw new Error("Payment is already voided");

      const now = new Date().toISOString();
      db.prepare(
        `UPDATE payments SET status = 'voided', void_reason = ?, voided_at = ?, voided_by = ? WHERE id = ?`
      ).run(reason.trim(), now, actor.id, paymentId);

      db.prepare(`UPDATE payment_allocations SET status = 'voided' WHERE payment_id = ?`).run(paymentId);

      db.prepare(
        `INSERT INTO ledger_entries (id, organization_id, vendor_id, entry_type, source_type, source_id, reference_code, debit_paisa, credit_paisa, entry_date, description, entered_by, entered_by_name, is_demo, created_at)
         VALUES (?, ?, ?, 'reversal', 'payment', ?, ?, ?, 0, ?, ?, ?, ?, 0, ?)`
      ).run(
        crypto.randomUUID(),
        actor.organizationId,
        payment.vendor_id,
        payment.id,
        `${payment.voucher_number}-REV`,
        payment.amount_paisa,
        todayDatePK(),
        `VOID / REVERSAL of Payment ${payment.voucher_number} - Reason: ${reason.trim()}`,
        actor.id,
        actor.name,
        now
      );

      this.insertAudit(
        db,
        actor,
        "void",
        "payment",
        paymentId,
        { status: "posted", amountPaisa: payment.amount_paisa },
        { status: "voided" },
        reason.trim()
      );
    });

    const updated = await this.getPayment(actor.organizationId, paymentId);
    if (!updated) throw new Error("Payment not found after void");
    return updated;
  }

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
    const db = getDb();
    const rows = db
      .prepare(
        `SELECT * FROM ledger_entries
         WHERE organization_id = ? AND vendor_id = ?
         ORDER BY entry_date ASC, CASE WHEN entry_type = 'opening_balance' THEN 0 ELSE 1 END ASC, created_at ASC, id ASC`
      )
      .all(orgId, vendorId) as Array<{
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
      is_demo: number;
      created_at: string;
    }>;

    const raw: RawLedgerRow[] = rows.map((r) => ({
      id: r.id,
      organizationId: r.organization_id,
      vendorId: r.vendor_id,
      entryType: r.entry_type,
      sourceType: r.source_type,
      sourceId: r.source_id,
      referenceCode: r.reference_code,
      debitPaisa: r.debit_paisa,
      creditPaisa: r.credit_paisa,
      entryDate: r.entry_date,
      description: r.description,
      enteredBy: r.entered_by,
      enteredByName: r.entered_by_name,
      isDemo: Boolean(r.is_demo),
      createdAt: r.created_at,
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
      filtered.length > 0
        ? filtered[filtered.length - 1].runningBalancePaisa
        : openingCarryForwardPaisa;

    return {
      openingCarryForwardPaisa,
      closingBalancePaisa,
      entries: filtered,
    };
  }

  async getDashboardStats(
    orgId: string,
    dateFrom?: string,
    dateTo?: string
  ): Promise<DashboardStats> {
    const db = getDb();
    const org = await this.getOrganization(orgId);
    const thresholds = org.preferences.agingThresholds;
    const asOfDate = dateTo || todayDatePK();

    // All-time vendor balances (aggregate query)
    const vendorBalances = db
      .prepare(
        `SELECT v.id, v.name, v.status,
                COALESCE(SUM(le.debit_paisa - le.credit_paisa), 0) as balance_paisa
         FROM vendors v
         LEFT JOIN ledger_entries le ON le.vendor_id = v.id AND le.organization_id = v.organization_id
         WHERE v.organization_id = ?
         GROUP BY v.id`
      )
      .all(orgId) as Array<{ id: string; name: string; status: string; balance_paisa: number }>;

    let allTimeTotalPayablePaisa = 0;
    let allTimeTotalAdvancePaisa = 0;
    let allTimeActiveVendors = 0;
    for (const vb of vendorBalances) {
      if (vb.status === "active") allTimeActiveVendors++;
      if (vb.balance_paisa > 0) allTimeTotalPayablePaisa += vb.balance_paisa;
      else if (vb.balance_paisa < 0) allTimeTotalAdvancePaisa += Math.abs(vb.balance_paisa);
    }

    // Aging & Overdue (> threshold[0], i.e. > 30 days) from unpaid posted bills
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
      if (ar.ageDays > thresholds[0]) {
        allTimeOverduePayablesPaisa += ar.remainingPaisa;
      }
    }

    // Period purchases & payments
    const billDateFilter =
      (dateFrom ? " AND b.bill_date >= ?" : "") + (dateTo ? " AND b.bill_date <= ?" : "");
    const billFilterArgs: string[] = [orgId];
    if (dateFrom) billFilterArgs.push(dateFrom);
    if (dateTo) billFilterArgs.push(dateTo);

    const periodBillAgg = db
      .prepare(
        `SELECT COALESCE(SUM(b.total_paisa), 0) as total, COUNT(*) as cnt
         FROM purchase_bills b
         WHERE b.organization_id = ? AND b.status = 'posted'${billDateFilter}`
      )
      .get(...billFilterArgs) as { total: number; cnt: number };

    const payDateFilter =
      (dateFrom ? " AND p.payment_date >= ?" : "") + (dateTo ? " AND p.payment_date <= ?" : "");
    const payFilterArgs: string[] = [orgId];
    if (dateFrom) payFilterArgs.push(dateFrom);
    if (dateTo) payFilterArgs.push(dateTo);

    const periodPayAgg = db
      .prepare(
        `SELECT COALESCE(SUM(p.amount_paisa), 0) as total, COUNT(*) as cnt
         FROM payments p
         WHERE p.organization_id = ? AND p.status = 'posted'${payDateFilter}`
      )
      .get(...payFilterArgs) as { total: number; cnt: number };

    // Category-wise purchase breakdown (itemized lines + simple bill primary_category_id)
    const simpleCatRows = db
      .prepare(
        `SELECT vc.id as cat_id, vc.name as cat_name, SUM(b.total_paisa) as total_paisa, COUNT(*) as bill_count
         FROM purchase_bills b
         JOIN vendor_categories vc ON vc.id = b.primary_category_id
         WHERE b.organization_id = ? AND b.status = 'posted' AND b.mode = 'simple'${billDateFilter}
         GROUP BY vc.id`
      )
      .all(...billFilterArgs) as Array<{
      cat_id: string;
      cat_name: string;
      total_paisa: number;
      bill_count: number;
    }>;

    const itemCatRows = db
      .prepare(
        `SELECT vc.id as cat_id, vc.name as cat_name, SUM(pi.line_total_paisa) as total_paisa, COUNT(DISTINCT b.id) as bill_count
         FROM purchase_items pi
         JOIN purchase_bills b ON b.id = pi.bill_id
         JOIN vendor_categories vc ON vc.id = pi.category_id
         WHERE b.organization_id = ? AND b.status = 'posted' AND b.mode = 'itemized'${billDateFilter}
         GROUP BY vc.id`
      )
      .all(...billFilterArgs) as Array<{
      cat_id: string;
      cat_name: string;
      total_paisa: number;
      bill_count: number;
    }>;

    const catAgg = new Map<string, { categoryId: string; categoryName: string; totalPaisa: number; billCount: number }>();
    for (const r of [...simpleCatRows, ...itemCatRows]) {
      const existing = catAgg.get(r.cat_id);
      if (existing) {
        existing.totalPaisa += r.total_paisa;
        existing.billCount += r.bill_count;
      } else {
        catAgg.set(r.cat_id, {
          categoryId: r.cat_id,
          categoryName: r.cat_name,
          totalPaisa: r.total_paisa,
          billCount: r.bill_count,
        });
      }
    }

    // Monthly trend (purchases vs payments)
    const monthlyPurchases = db
      .prepare(
        `SELECT substr(b.bill_date, 1, 7) as ym, SUM(b.total_paisa) as total
         FROM purchase_bills b
         WHERE b.organization_id = ? AND b.status = 'posted'${billDateFilter}
         GROUP BY ym ORDER BY ym ASC`
      )
      .all(...billFilterArgs) as Array<{ ym: string; total: number }>;

    const monthlyPayments = db
      .prepare(
        `SELECT substr(p.payment_date, 1, 7) as ym, SUM(p.amount_paisa) as total
         FROM payments p
         WHERE p.organization_id = ? AND p.status = 'posted'${payDateFilter}
         GROUP BY ym ORDER BY ym ASC`
      )
      .all(...payFilterArgs) as Array<{ ym: string; total: number }>;

    const monthSet = new Set<string>([
      ...monthlyPurchases.map((m) => m.ym),
      ...monthlyPayments.map((m) => m.ym),
    ]);
    const purchMap = new Map(monthlyPurchases.map((m) => [m.ym, m.total]));
    const payMap = new Map(monthlyPayments.map((m) => [m.ym, m.total]));
    const monthlyTrend = Array.from(monthSet)
      .sort()
      .map((ym) => {
        const [y, m] = ym.split("-").map(Number);
        const dt = new Date(Date.UTC(y, m - 1, 1));
        const label = dt.toLocaleDateString("en-US", { month: "short", year: "2-digit", timeZone: "UTC" });
        return {
          month: ym,
          label,
          purchasesPaisa: purchMap.get(ym) ?? 0,
          paymentsPaisa: payMap.get(ym) ?? 0,
        };
      });

    // Top vendors by purchase in period + outstanding balance
    const topPurchaseRows = db
      .prepare(
        `SELECT v.id as vendor_id, v.name as vendor_name, COALESCE(SUM(b.total_paisa), 0) as purchases_paisa
         FROM vendors v
         JOIN purchase_bills b ON b.vendor_id = v.id
         WHERE b.organization_id = ? AND b.status = 'posted'${billDateFilter}
         GROUP BY v.id
         ORDER BY purchases_paisa DESC
         LIMIT 6`
      )
      .all(...billFilterArgs) as Array<{ vendor_id: string; vendor_name: string; purchases_paisa: number }>;

    const balByVendor = new Map(vendorBalances.map((v) => [v.id, v.balance_paisa]));
    const topVendorsByPurchase = topPurchaseRows.map((r) => ({
      vendorId: r.vendor_id,
      vendorName: r.vendor_name,
      purchasesPaisa: r.purchases_paisa,
      outstandingPaisa: balByVendor.get(r.vendor_id) ?? 0,
    }));

    // Highest outstanding vendors
    const catMap = this.getCategoriesMap(db, orgId);
    const allVendorCats = db.prepare(`SELECT vendor_id, category_id FROM vendor_category_links`).all() as Array<{
      vendor_id: string;
      category_id: string;
    }>;
    const vendorCatNames = new Map<string, string[]>();
    for (const vc of allVendorCats) {
      const cat = catMap.get(vc.category_id);
      if (!cat) continue;
      const arr = vendorCatNames.get(vc.vendor_id) ?? [];
      arr.push(cat.name);
      vendorCatNames.set(vc.vendor_id, arr);
    }

    const highestOutstandingVendors = vendorBalances
      .filter((v) => v.balance_paisa > 0)
      .sort((a, b) => b.balance_paisa - a.balance_paisa)
      .slice(0, 6)
      .map((v) => ({
        vendorId: v.id,
        vendorName: v.name,
        categories: vendorCatNames.get(v.id) ?? [],
        balancePaisa: v.balance_paisa,
      }));

    const demoFlagRow = db
      .prepare(
        `SELECT EXISTS(SELECT 1 FROM vendors WHERE organization_id = ? AND is_demo = 1) as has_demo`
      )
      .get(orgId) as { has_demo: number };

    const recentPurchasesRes = await this.listBills(orgId, { page: 1, pageSize: 5 });
    const recentPaymentsRes = await this.listPayments(orgId, { page: 1, pageSize: 5 });

    return {
      allTimeTotalPayablePaisa,
      allTimeTotalAdvancePaisa,
      allTimeActiveVendors,
      allTimeOverduePayablesPaisa,
      periodPurchasesPaisa: periodBillAgg.total,
      periodPaymentsPaisa: periodPayAgg.total,
      periodBillCount: periodBillAgg.cnt,
      periodPaymentCount: periodPayAgg.cnt,
      hasDemoData: Boolean(demoFlagRow.has_demo),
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
    const db = getDb();
    const org = await this.getOrganization(orgId);
    const refDate = asOfDate || todayDatePK();

    const rows = db
      .prepare(
        `SELECT b.id, b.internal_ref, b.vendor_bill_number, b.vendor_id, v.name as vendor_name,
                b.bill_date, b.total_paisa,
                COALESCE((SELECT SUM(pa.allocated_paisa) FROM payment_allocations pa WHERE pa.purchase_bill_id = b.id AND pa.status = 'active'), 0) as allocated_paisa
         FROM purchase_bills b
         JOIN vendors v ON v.id = b.vendor_id
         WHERE b.organization_id = ? AND b.status = 'posted' AND b.bill_date <= ?
         ORDER BY b.bill_date ASC`
      )
      .all(orgId, refDate) as Array<{
      id: string;
      internal_ref: string;
      vendor_bill_number: string | null;
      vendor_id: string;
      vendor_name: string;
      bill_date: string;
      total_paisa: number;
      allocated_paisa: number;
    }>;

    const result: AgingReportRow[] = [];
    for (const r of rows) {
      const remainingPaisa = Math.max(0, r.total_paisa - r.allocated_paisa);
      if (remainingPaisa <= 0) continue;
      const { bucket, ageDays } = classifyAgingBucket(
        r.bill_date,
        refDate,
        org.preferences.agingThresholds
      );
      result.push({
        billId: r.id,
        internalRef: r.internal_ref,
        vendorBillNumber: r.vendor_bill_number,
        vendorId: r.vendor_id,
        vendorName: r.vendor_name,
        billDate: r.bill_date,
        totalPaisa: r.total_paisa,
        allocatedPaisa: r.allocated_paisa,
        remainingPaisa,
        ageDays,
        bucket,
      });
    }
    return result;
  }

  async createAttachmentRecord(
    actor: SessionUser,
    input: {
      entityType: "purchase_bill" | "payment" | "vendor";
      entityId: string;
      storagePath: string;
      fileName: string;
      mimeType: string;
      sizeBytes: number;
    }
  ): Promise<AttachmentRecord> {
    const db = getDb();
    const id = crypto.randomUUID();
    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO attachments (id, organization_id, entity_type, entity_id, storage_path, file_name, mime_type, size_bytes, uploaded_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      actor.organizationId,
      input.entityType,
      input.entityId,
      input.storagePath,
      input.fileName,
      input.mimeType,
      input.sizeBytes,
      actor.id,
      now
    );

    return {
      id,
      organizationId: actor.organizationId,
      entityType: input.entityType,
      entityId: input.entityId,
      storagePath: input.storagePath,
      fileName: input.fileName,
      mimeType: input.mimeType,
      sizeBytes: input.sizeBytes,
      uploadedBy: actor.id,
      createdAt: now,
    };
  }

  async getAttachment(orgId: string, attachmentId: string): Promise<AttachmentRecord | null> {
    const db = getDb();
    const row = db
      .prepare(`SELECT * FROM attachments WHERE id = ? AND organization_id = ?`)
      .get(attachmentId, orgId) as
      | {
          id: string;
          organization_id: string;
          entity_type: AttachmentRecord["entityType"];
          entity_id: string;
          storage_path: string;
          file_name: string;
          mime_type: string;
          size_bytes: number;
          uploaded_by: string | null;
          created_at: string;
        }
      | undefined;
    if (!row) return null;
    return {
      id: row.id,
      organizationId: row.organization_id,
      entityType: row.entity_type,
      entityId: row.entity_id,
      storagePath: row.storage_path,
      fileName: row.file_name,
      mimeType: row.mime_type,
      sizeBytes: row.size_bytes,
      uploadedBy: row.uploaded_by,
      createdAt: row.created_at,
    };
  }

  async getAttachmentBlob(orgId: string, attachmentId: string): Promise<Buffer | null> {
    const att = await this.getAttachment(orgId, attachmentId);
    if (!att) return null;
    return readLocalAttachmentFile(att.storagePath);
  }

  async listVendorDocuments(orgId: string, vendorId: string): Promise<AttachmentRecord[]> {
    const db = getDb();
    const rows = db
      .prepare(
        `SELECT a.* FROM attachments a
         WHERE a.organization_id = ? AND (
           (a.entity_type = 'vendor' AND a.entity_id = ?)
           OR (a.entity_type = 'purchase_bill' AND a.entity_id IN (SELECT id FROM purchase_bills WHERE vendor_id = ?))
           OR (a.entity_type = 'payment' AND a.entity_id IN (SELECT id FROM payments WHERE vendor_id = ?))
         )
         ORDER BY a.created_at DESC`
      )
      .all(orgId, vendorId, vendorId, vendorId) as Array<{
      id: string;
      organization_id: string;
      entity_type: AttachmentRecord["entityType"];
      entity_id: string;
      storage_path: string;
      file_name: string;
      mime_type: string;
      size_bytes: number;
      uploaded_by: string | null;
      created_at: string;
    }>;

    return rows.map((row) => ({
      id: row.id,
      organizationId: row.organization_id,
      entityType: row.entity_type,
      entityId: row.entity_id,
      storagePath: row.storage_path,
      fileName: row.file_name,
      mimeType: row.mime_type,
      sizeBytes: row.size_bytes,
      uploadedBy: row.uploaded_by,
      createdAt: row.created_at,
    }));
  }

  async linkAttachmentToEntity(
    actor: SessionUser,
    attachmentId: string,
    entityType: "purchase_bill" | "payment",
    entityId: string
  ): Promise<void> {
    const db = getDb();
    withTransaction(db, () => {
      db.prepare(
        `UPDATE attachments SET entity_type = ?, entity_id = ? WHERE id = ? AND organization_id = ?`
      ).run(entityType, entityId, attachmentId, actor.organizationId);
      const table = entityType === "purchase_bill" ? "purchase_bills" : "payments";
      db.prepare(`UPDATE ${table} SET attachment_id = ? WHERE id = ? AND organization_id = ?`).run(
        attachmentId,
        entityId,
        actor.organizationId
      );
    });
  }

  async listAuditLogs(
    orgId: string,
    params: AuditFilterParams
  ): Promise<PaginatedResult<AuditLogEntry>> {
    const db = getDb();
    const page = Math.max(1, params.page ?? 1);
    const pageSize = Math.min(200, Math.max(1, params.pageSize ?? 40));

    const where: string[] = ["organization_id = ?"];
    const args: (string | number)[] = [orgId];

    if (params.action && params.action !== "all") {
      where.push("action = ?");
      args.push(params.action);
    }
    if (params.entityType && params.entityType !== "all") {
      where.push("entity_type = ?");
      args.push(params.entityType);
    }
    if (params.actorId && params.actorId !== "all") {
      where.push("actor_id = ?");
      args.push(params.actorId);
    }
    if (params.dateFrom) {
      where.push("substr(timestamp, 1, 10) >= ?");
      args.push(params.dateFrom);
    }
    if (params.dateTo) {
      where.push("substr(timestamp, 1, 10) <= ?");
      args.push(params.dateTo);
    }
    if (params.search && params.search.trim().length > 0) {
      const q = `%${params.search.trim().toLowerCase()}%`;
      where.push(
        "(LOWER(actor_name) LIKE ? OR LOWER(action) LIKE ? OR LOWER(entity_type) LIKE ? OR LOWER(COALESCE(reason, '')) LIKE ?)"
      );
      args.push(q, q, q, q);
    }

    const whereSql = where.join(" AND ");
    const countRow = db
      .prepare(`SELECT COUNT(*) as cnt FROM audit_logs WHERE ${whereSql}`)
      .get(...args) as { cnt: number };

    const rows = db
      .prepare(
        `SELECT * FROM audit_logs WHERE ${whereSql} ORDER BY timestamp DESC LIMIT ? OFFSET ?`
      )
      .all(...args, pageSize, (page - 1) * pageSize) as Array<{
      id: string;
      organization_id: string;
      actor_id: string | null;
      actor_name: string;
      actor_role: string;
      action: string;
      entity_type: string;
      entity_id: string | null;
      before_json: string | null;
      after_json: string | null;
      reason: string | null;
      timestamp: string;
    }>;

    return {
      items: rows.map((r) => ({
        id: r.id,
        organizationId: r.organization_id,
        actorId: r.actor_id,
        actorName: r.actor_name,
        actorRole: r.actor_role,
        action: r.action,
        entityType: r.entity_type,
        entityId: r.entity_id,
        beforeJson: r.before_json,
        afterJson: r.after_json,
        reason: r.reason,
        timestamp: r.timestamp,
      })),
      total: countRow.cnt,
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
    const db = getDb();
    this.insertAudit(db, actor, action, entityType, entityId, beforeData, afterData, reason);
  }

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
    const db = getDb();
    const organization = await this.getOrganization(orgId);
    const categories = await this.listCategories(orgId, true);
    const vendorsRes = await this.listVendors(orgId, { page: 1, pageSize: 100000 });
    const vendors = filters?.vendorId && filters.vendorId !== "all"
      ? vendorsRes.items.filter((v) => v.id === filters.vendorId)
      : vendorsRes.items;

    const obRows = db
      .prepare(
        `SELECT ob.*, p.name as entered_by_name FROM opening_balances ob
         LEFT JOIN profiles p ON p.id = ob.entered_by
         WHERE ob.organization_id = ?${filters?.vendorId && filters.vendorId !== "all" ? " AND ob.vendor_id = ?" : ""}`
      )
      .all(
        ...(filters?.vendorId && filters.vendorId !== "all" ? [orgId, filters.vendorId] : [orgId])
      ) as Array<{
      id: string;
      organization_id: string;
      vendor_id: string;
      amount_paisa: number;
      balance_type: BalanceType;
      effective_date: string;
      note: string | null;
      is_demo: number;
      entered_by: string | null;
      entered_by_name: string | null;
      created_at: string;
      updated_at: string;
    }>;

    const openingBalances: OpeningBalance[] = obRows.map((row) => ({
      id: row.id,
      organizationId: row.organization_id,
      vendorId: row.vendor_id,
      amountPaisa: row.amount_paisa,
      balanceType: row.balance_type,
      effectiveDate: row.effective_date,
      note: row.note,
      isDemo: Boolean(row.is_demo),
      enteredBy: row.entered_by,
      enteredByName: row.entered_by_name,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    }));

    const billWhere: string[] = ["b.organization_id = ?"];
    const billArgs: string[] = [orgId];
    if (filters?.vendorId && filters.vendorId !== "all") {
      billWhere.push("b.vendor_id = ?");
      billArgs.push(filters.vendorId);
    }
    if (filters?.status && filters.status !== "all") {
      billWhere.push("b.status = ?");
      billArgs.push(filters.status);
    }
    if (filters?.dateFrom) {
      billWhere.push("b.bill_date >= ?");
      billArgs.push(filters.dateFrom);
    }
    if (filters?.dateTo) {
      billWhere.push("b.bill_date <= ?");
      billArgs.push(filters.dateTo);
    }
    if (filters?.categoryId && filters.categoryId !== "all") {
      billWhere.push(
        "(b.primary_category_id = ? OR EXISTS (SELECT 1 FROM purchase_items pi WHERE pi.bill_id = b.id AND pi.category_id = ?))"
      );
      billArgs.push(filters.categoryId, filters.categoryId);
    }
    if (filters?.search && filters.search.trim().length > 0) {
      const q = `%${filters.search.trim().toLowerCase()}%`;
      billWhere.push(
        "(LOWER(b.internal_ref) LIKE ? OR LOWER(COALESCE(b.vendor_bill_number, '')) LIKE ? OR LOWER(v.name) LIKE ? OR LOWER(COALESCE(b.notes, '')) LIKE ?)"
      );
      billArgs.push(q, q, q, q);
    }
    const allocatedSub = `COALESCE((SELECT SUM(pa.allocated_paisa) FROM payment_allocations pa WHERE pa.purchase_bill_id = b.id AND pa.status = 'active'), 0)`;
    if (filters?.paymentStatus === "unpaid") {
      billWhere.push(`b.status = 'posted' AND ${allocatedSub} = 0`);
    } else if (filters?.paymentStatus === "partial") {
      billWhere.push(`b.status = 'posted' AND ${allocatedSub} > 0 AND ${allocatedSub} < b.total_paisa`);
    } else if (filters?.paymentStatus === "paid") {
      billWhere.push(`b.status = 'posted' AND ${allocatedSub} >= b.total_paisa`);
    }

    const rawBillRows = db
      .prepare(
        `SELECT b.*,
                v.name as vendor_name,
                po.po_number,
                att.file_name as attachment_file_name,
                p.name as entered_by_name,
                ${allocatedSub} as allocated_paisa
         FROM purchase_bills b
         JOIN vendors v ON v.id = b.vendor_id
         LEFT JOIN purchase_orders po ON po.id = b.po_id
         LEFT JOIN attachments att ON att.id = b.attachment_id
         LEFT JOIN profiles p ON p.id = b.entered_by
         WHERE ${billWhere.join(" AND ")}
         ORDER BY b.bill_date DESC, b.created_at DESC`
      )
      .all(...billArgs) as Parameters<LocalSqliteRepository["hydrateBills"]>[2];

    const billsWithItems = this.hydrateBills(db, orgId, rawBillRows, true);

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
  }

  async listBackups(orgId: string): Promise<BackupRecord[]> {
    const db = getDb();
    const rows = db
      .prepare(`SELECT * FROM backup_records WHERE organization_id = ? ORDER BY created_at DESC LIMIT 50`)
      .all(orgId) as Array<{
      id: string;
      organization_id: string;
      backup_type: BackupRecord["backupType"];
      status: BackupRecord["status"];
      file_path: string | null;
      size_bytes: number;
      record_counts_json: string | null;
      created_by: string | null;
      created_by_name: string;
      note: string | null;
      is_simulated: number;
      created_at: string;
    }>;

    return rows.map((r) => ({
      id: r.id,
      organizationId: r.organization_id,
      backupType: r.backup_type,
      status: r.status,
      filePath: r.file_path,
      sizeBytes: r.size_bytes,
      recordCountsJson: r.record_counts_json,
      createdBy: r.created_by,
      createdByName: r.created_by_name,
      note: r.note,
      isSimulated: Boolean(r.is_simulated),
      createdAt: r.created_at,
    }));
  }

  async createBackup(actor: SessionUser, note?: string): Promise<BackupRecord> {
    assertAdmin(actor);
    const db = getDb();

    // Flush WAL to main SQLite file before reading snapshot
    db.exec("PRAGMA wal_checkpoint(TRUNCATE)");

    const counts = {
      vendors: (db.prepare(`SELECT COUNT(*) as c FROM vendors WHERE organization_id = ?`).get(actor.organizationId) as { c: number }).c,
      bills: (db.prepare(`SELECT COUNT(*) as c FROM purchase_bills WHERE organization_id = ?`).get(actor.organizationId) as { c: number }).c,
      payments: (db.prepare(`SELECT COUNT(*) as c FROM payments WHERE organization_id = ?`).get(actor.organizationId) as { c: number }).c,
      attachments: (db.prepare(`SELECT COUNT(*) as c FROM attachments WHERE organization_id = ?`).get(actor.organizationId) as { c: number }).c,
    };

    const zip = new JSZip();
    const dbBuffer = fs.readFileSync(getDbFilePath());
    zip.file("rcg_khata_demo.sqlite", dbBuffer);

    const attDir = path.join(getLocalAttachmentsDir(), actor.organizationId);
    if (fs.existsSync(attDir)) {
      const files = fs.readdirSync(attDir);
      const attFolder = zip.folder(`attachments/${actor.organizationId}`);
      for (const file of files) {
        const full = path.join(attDir, file);
        if (fs.statSync(full).isFile()) {
          attFolder?.file(file, fs.readFileSync(full));
        }
      }
    }

    zip.file(
      "manifest.json",
      JSON.stringify(
        {
          createdAt: new Date().toISOString(),
          organizationId: actor.organizationId,
          createdBy: actor.name,
          mode: "local_sqlite_snapshot",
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
    const fullBackupPath = path.join(getLocalBackupsDir(), fileName);
    fs.writeFileSync(fullBackupPath, archiveBuf);

    const now = new Date().toISOString();
    db.prepare(
      `INSERT INTO backup_records (id, organization_id, backup_type, status, file_path, size_bytes, record_counts_json, created_by, created_by_name, note, is_simulated, created_at)
       VALUES (?, ?, 'local_snapshot', 'success', ?, ?, ?, ?, ?, ?, 0, ?)`
    ).run(
      id,
      actor.organizationId,
      fileName,
      archiveBuf.length,
      JSON.stringify(counts),
      actor.id,
      actor.name,
      note?.trim() || "Manual local database + attachments backup snapshot",
      now
    );

    this.insertAudit(
      db,
      actor,
      "backup",
      "backup_record",
      id,
      null,
      { fileName, sizeBytes: archiveBuf.length, counts },
      note || "Created manual backup snapshot"
    );

    return {
      id,
      organizationId: actor.organizationId,
      backupType: "local_snapshot",
      status: "success",
      filePath: fileName,
      sizeBytes: archiveBuf.length,
      recordCountsJson: JSON.stringify(counts),
      createdBy: actor.id,
      createdByName: actor.name,
      note: note?.trim() || "Manual local database + attachments backup snapshot",
      isSimulated: false,
      createdAt: now,
    };
  }

  async getBackupRecord(orgId: string, backupId: string): Promise<BackupRecord | null> {
    const list = await this.listBackups(orgId);
    return list.find((b) => b.id === backupId) ?? null;
  }

  async getBackupBlob(orgId: string, backupId: string): Promise<Buffer | null> {
    const record = await this.getBackupRecord(orgId, backupId);
    if (!record || record.isSimulated || !record.filePath) return null;
    const baseDir = path.resolve(getLocalBackupsDir());
    const fullPath = path.resolve(baseDir, path.basename(record.filePath));
    if (!fullPath.startsWith(baseDir + path.sep) || !fs.existsSync(fullPath)) return null;
    return fs.readFileSync(fullPath);
  }

  async restoreBackup(actor: SessionUser, backupId: string, reason: string): Promise<BackupRecord> {
    assertAdmin(actor);
    getDb();
    const record = await this.getBackupRecord(actor.organizationId, backupId);
    if (!record) throw new Error("Backup record not found");
    if (record.isSimulated || !record.filePath) {
      throw new Error("Simulated cloud backup status entries cannot be restored locally; choose a local snapshot archive.");
    }

    const backupZipPath = path.join(getLocalBackupsDir(), path.basename(record.filePath));
    if (!fs.existsSync(backupZipPath)) {
      throw new Error("Backup archive file is missing on disk");
    }

    // Create a safety pre-restore backup first!
    await this.createBackup(actor, `Pre-restore automatic safety snapshot before restoring ${record.filePath}`);

    const zipData = await JSZip.loadAsync(fs.readFileSync(backupZipPath));
    const sqliteEntry = zipData.file("rcg_khata_demo.sqlite");
    if (!sqliteEntry) {
      throw new Error("Invalid backup archive: missing SQLite database payload");
    }
    const restoredDbBuf = await sqliteEntry.async("nodebuffer");

    // Close active SQLite handle, atomically swap DB + attachments, reopen and log audit!
    closeSingletonDb();
    const dbPath = getDbFilePath();
    fs.writeFileSync(`${dbPath}.tmp`, restoredDbBuf);
    for (const suffix of ["-wal", "-shm"]) {
      if (fs.existsSync(`${dbPath}${suffix}`)) {
        fs.unlinkSync(`${dbPath}${suffix}`);
      }
    }
    fs.renameSync(`${dbPath}.tmp`, dbPath);

    // Restore attachments from archive
    const attEntries = Object.keys(zipData.files).filter(
      (k) => k.startsWith(`attachments/${actor.organizationId}/`) && !zipData.files[k].dir
    );
    const targetAttDir = path.join(getLocalAttachmentsDir(), actor.organizationId);
    if (!fs.existsSync(targetAttDir)) {
      fs.mkdirSync(targetAttDir, { recursive: true });
    }
    for (const key of attEntries) {
      const fileBuf = await zipData.files[key].async("nodebuffer");
      const base = path.basename(key);
      fs.writeFileSync(path.join(targetAttDir, base), fileBuf);
    }

    const reopened = getDb();
    this.insertAudit(
      reopened,
      actor,
      "restore",
      "backup_record",
      backupId,
      null,
      { restoredFile: record.filePath },
      reason
    );

    return record;
  }

  async resetDemoData(actor: SessionUser): Promise<void> {
    assertAdmin(actor);
    if (process.env.DEMO_MODE === "false") {
      throw new AuthorizationError("Demo reset is disabled when DEMO_MODE is false");
    }
    const db = getDb();
    withTransaction(db, () => {
      seedDemoDatabase(db, true);
      this.insertAudit(
        db,
        actor,
        "demo_reset",
        "organization",
        actor.organizationId,
        null,
        { resetToSeed: true },
        "Admin triggered Reset Demo Data"
      );
    });
  }
}

// Helper for testing/diagnostics
export function __resetLocalDbSingletonForTests(): void {
  closeSingletonDb();
  singletonDb = null;
}

export const LOCAL_DEMO_ORG_ID = DEMO_ORG_ID;

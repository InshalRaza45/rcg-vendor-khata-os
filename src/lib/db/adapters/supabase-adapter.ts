import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { DataRepository } from "@/lib/db/repository";

/**
 * Modular Supabase PostgreSQL/Auth/Storage adapter.
 * Activated when DATA_MODE=supabase and NEXT_PUBLIC_SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY are provided.
 * Note: For atomic ledger + bill/payment commits in production PostgreSQL, deploy SQL RPC functions
 * alongside migrations 001 and 002.
 */
export function createSupabaseServerClient(): SupabaseClient {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey || url.includes("your-project-ref")) {
    throw new Error(
      "Supabase credentials are not configured. Set NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY or use DATA_MODE=local."
    );
  }
  return createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

export class SupabaseRepository implements DataRepository {
  private client: SupabaseClient;

  constructor() {
    this.client = createSupabaseServerClient();
  }

  getMode(): "local" | "supabase" {
    return "supabase";
  }

  async authenticateLocal(): Promise<never> {
    throw new Error("Use Supabase Auth signInWithPassword when DATA_MODE=supabase");
  }

  async getSessionUserById(userId: string, orgId: string) {
    const { data, error } = await this.client
      .from("profiles")
      .select("id, organization_id, name, email, role, active, can_export")
      .eq("id", userId)
      .eq("organization_id", orgId)
      .single();
    if (error || !data || !data.active) return null;
    return {
      id: data.id,
      organizationId: data.organization_id,
      name: data.name,
      email: data.email,
      role: data.role,
      active: data.active,
      canExport: data.can_export,
    };
  }

  async listUsers(orgId: string) {
    const { data, error } = await this.client
      .from("profiles")
      .select("*")
      .eq("organization_id", orgId)
      .order("name");
    if (error) throw new Error(error.message);
    return (data ?? []).map((r) => ({
      id: r.id,
      organizationId: r.organization_id,
      name: r.name,
      email: r.email,
      role: r.role,
      active: r.active,
      canExport: r.can_export,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    }));
  }

  async createUser(): Promise<never> {
    throw new Error("Supabase user creation uses supabase.auth.admin.createUser in production mode.");
  }
  async updateUser(): Promise<never> {
    throw new Error("Supabase user update not active in local demo.");
  }
  async getOrganization(orgId: string) {
    const { data, error } = await this.client.from("organizations").select("*").eq("id", orgId).single();
    if (error || !data) throw new Error(error?.message || "Organization not found");
    return {
      id: data.id,
      name: data.name,
      currency: data.currency,
      timezone: data.timezone,
      preferences: data.preferences,
    };
  }
  async updateOrganizationPreferences(): Promise<never> {
    throw new Error("Configure Supabase RPCs to update organization preferences in cloud mode.");
  }
  async listCategories(orgId: string, includeInactive = false) {
    let q = this.client.from("vendor_categories").select("*").eq("organization_id", orgId);
    if (!includeInactive) q = q.eq("active", true);
    const { data, error } = await q.order("sort_order");
    if (error) throw new Error(error.message);
    return (data ?? []).map((r) => ({
      id: r.id,
      organizationId: r.organization_id,
      name: r.name,
      slug: r.slug,
      active: r.active,
      sortOrder: r.sort_order,
      isDemo: r.is_demo,
    }));
  }
  async createCategory(): Promise<never> { throw new Error("Requires active Supabase connection."); }
  async toggleCategory(): Promise<never> { throw new Error("Requires active Supabase connection."); }
  async listVendors(): Promise<never> { throw new Error("Requires active Supabase connection."); }
  async findPotentialDuplicateVendors(): Promise<never> { throw new Error("Requires active Supabase connection."); }
  async getVendorSummary(): Promise<never> { throw new Error("Requires active Supabase connection."); }
  async getVendorOpeningBalance(): Promise<never> { throw new Error("Requires active Supabase connection."); }
  async createVendor(): Promise<never> { throw new Error("Requires active Supabase connection."); }
  async updateVendor(): Promise<never> { throw new Error("Requires active Supabase connection."); }
  async upsertOpeningBalance(): Promise<never> { throw new Error("Requires active Supabase connection."); }
  async listPurchaseOrders(): Promise<never> { throw new Error("Requires active Supabase connection."); }
  async getPurchaseOrder(): Promise<never> { throw new Error("Requires active Supabase connection."); }
  async getPurchaseOrderDetail(): Promise<never> { throw new Error("Requires active Supabase connection."); }
  async createPurchaseOrder(): Promise<never> { throw new Error("Requires active Supabase connection."); }
  async updatePurchaseOrder(): Promise<never> { throw new Error("Requires active Supabase connection."); }
  async receivePurchaseOrderGoods(): Promise<never> { throw new Error("Requires active Supabase connection."); }
  async cancelPurchaseOrder(): Promise<never> { throw new Error("Requires active Supabase connection."); }
  async listBills(): Promise<never> { throw new Error("Requires active Supabase connection."); }
  async getBill(): Promise<never> { throw new Error("Requires active Supabase connection."); }
  async getUnpaidBillsForVendor(): Promise<never> { throw new Error("Requires active Supabase connection."); }
  async createPurchaseBill(): Promise<never> { throw new Error("Requires active Supabase connection."); }
  async updatePurchaseBill(): Promise<never> { throw new Error("Requires active Supabase connection."); }
  async voidPurchaseBill(): Promise<never> { throw new Error("Requires active Supabase connection."); }
  async listPayments(): Promise<never> { throw new Error("Requires active Supabase connection."); }
  async getPayment(): Promise<never> { throw new Error("Requires active Supabase connection."); }
  async createPayment(): Promise<never> { throw new Error("Requires active Supabase connection."); }
  async updatePaymentAllocations(): Promise<never> { throw new Error("Requires active Supabase connection."); }
  async voidPayment(): Promise<never> { throw new Error("Requires active Supabase connection."); }
  async getVendorLedger(): Promise<never> { throw new Error("Requires active Supabase connection."); }
  async getDashboardStats(): Promise<never> { throw new Error("Requires active Supabase connection."); }
  async getAgingReport(): Promise<never> { throw new Error("Requires active Supabase connection."); }
  async createAttachmentRecord(): Promise<never> { throw new Error("Requires active Supabase connection."); }
  async getAttachment(): Promise<never> { throw new Error("Requires active Supabase connection."); }
  async getAttachmentBlob(): Promise<never> { throw new Error("Requires active Supabase connection."); }
  async listVendorDocuments(): Promise<never> { throw new Error("Requires active Supabase connection."); }
  async linkAttachmentToEntity(): Promise<never> { throw new Error("Requires active Supabase connection."); }
  async listAuditLogs(): Promise<never> { throw new Error("Requires active Supabase connection."); }
  async recordAuditEvent(): Promise<never> { throw new Error("Requires active Supabase connection."); }
  async getAllExportDataset(): Promise<never> { throw new Error("Requires active Supabase connection."); }
  async listBackups(): Promise<never> { throw new Error("Requires active Supabase connection."); }
  async createBackup(): Promise<never> { throw new Error("Requires active Supabase connection."); }
  async getBackupRecord(): Promise<never> { throw new Error("Requires active Supabase connection."); }
  async getBackupBlob(): Promise<never> { throw new Error("Requires active Supabase connection."); }
  async restoreBackup(): Promise<never> { throw new Error("Requires active Supabase connection."); }
  async resetDemoData(): Promise<never> { throw new Error("Reset demo data is only available in DEMO/LOCAL mode."); }
}

import type {
  AttachmentRecord,
  AuditLogEntry,
  BackupRecord,
  BalanceType,
  BillMode,
  DashboardStats,
  DataMode,
  ItemUnit,
  LedgerEntry,
  OpeningBalance,
  Organization,
  OrganizationPreferences,
  POStatus,
  Payment,
  PaymentMethod,
  PurchaseBill,
  PurchaseOrder,
  PurchaseOrderDetail,
  PurchaseOrderReceipt,
  SessionUser,
  UserProfile,
  UserRole,
  Vendor,
  VendorCategory,
  VendorStatus,
  VendorSummary,
} from "@/types/domain";

export interface VendorFilterParams {
  search?: string;
  categoryId?: string;
  status?: VendorStatus | "all";
  balanceFilter?: "all" | "payable" | "advance" | "settled";
  page?: number;
  pageSize?: number;
}

export interface POFilterParams {
  vendorId?: string;
  status?: POStatus | "all";
  search?: string;
}

export interface BillFilterParams {
  vendorId?: string;
  categoryId?: string;
  status?: "posted" | "voided" | "all";
  paymentStatus?: "unpaid" | "partial" | "paid" | "all";
  dateFrom?: string;
  dateTo?: string;
  search?: string;
  page?: number;
  pageSize?: number;
}

export interface PaymentFilterParams {
  vendorId?: string;
  method?: PaymentMethod | "all";
  status?: "posted" | "voided" | "all";
  dateFrom?: string;
  dateTo?: string;
  search?: string;
  page?: number;
  pageSize?: number;
}

export interface AuditFilterParams {
  action?: string;
  entityType?: string;
  actorId?: string;
  dateFrom?: string;
  dateTo?: string;
  search?: string;
  page?: number;
  pageSize?: number;
}

export interface PaginatedResult<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}

export interface CreateVendorInput {
  name: string;
  phone?: string | null;
  company?: string | null;
  address?: string | null;
  notes?: string | null;
  status: VendorStatus;
  categoryIds: string[];
  openingBalance?: {
    amountPaisa: number;
    balanceType: BalanceType;
    effectiveDate: string;
    note?: string | null;
  } | null;
}

export interface UpdateVendorInput {
  name: string;
  phone?: string | null;
  company?: string | null;
  address?: string | null;
  notes?: string | null;
  status: VendorStatus;
  categoryIds: string[];
}

export interface CreateBillInput {
  vendorId: string;
  vendorBillNumber?: string | null;
  billDate: string;
  receivedDate?: string | null;
  mode: BillMode;
  totalPaisa?: number;
  primaryCategoryId?: string | null;
  poId?: string | null;
  notes?: string | null;
  attachmentId?: string | null;
  items?: {
    description: string;
    categoryId: string;
    quantity: number;
    unit: ItemUnit;
    ratePaisa: number;
    poItemId?: string | null;
  }[];
}

export interface UpdateBillInput {
  vendorBillNumber?: string | null;
  billDate: string;
  receivedDate?: string | null;
  mode: BillMode;
  totalPaisa?: number;
  primaryCategoryId?: string | null;
  poId?: string | null;
  notes?: string | null;
  attachmentId?: string | null;
  items?: {
    description: string;
    categoryId: string;
    quantity: number;
    unit: ItemUnit;
    ratePaisa: number;
    poItemId?: string | null;
  }[];
  reason: string;
}

export interface CreatePaymentInput {
  vendorId: string;
  paymentDate: string;
  amountPaisa: number;
  method: PaymentMethod;
  reference?: string | null;
  notes?: string | null;
  attachmentId?: string | null;
  allocations: {
    purchaseBillId: string;
    allocatedPaisa: number;
  }[];
}

export interface CreatePOInput {
  vendorId: string;
  poNumber?: string;
  orderDate: string;
  expectedDate?: string | null;
  notes?: string | null;
  items: {
    description: string;
    categoryId?: string | null;
    orderedQty: number;
    unit: ItemUnit;
    estimatedRatePaisa: number;
  }[];
}

export interface UpdatePOInput {
  orderDate: string;
  expectedDate?: string | null;
  notes?: string | null;
  reason: string;
  items: {
    id?: string;
    description: string;
    categoryId?: string | null;
    orderedQty: number;
    unit: ItemUnit;
    estimatedRatePaisa: number;
  }[];
}

export interface ReceivePOInput {
  receivedDate: string;
  reference?: string | null;
  notes?: string | null;
  overReceiptApproved?: boolean;
  overReceiptReason?: string | null;
  items: {
    poItemId: string;
    receivedQty: number;
  }[];
}

export interface AgingReportRow {
  billId: string;
  internalRef: string;
  vendorBillNumber: string | null;
  vendorId: string;
  vendorName: string;
  billDate: string;
  totalPaisa: number;
  allocatedPaisa: number;
  remainingPaisa: number;
  ageDays: number;
  bucket: "0-30" | "31-60" | "61-90" | "90+";
}

export interface DataRepository {
  getMode(): DataMode;

  // Auth & Users
  authenticateLocal(email: string, password: string): Promise<SessionUser | null>;
  getSessionUserById(userId: string, orgId: string): Promise<SessionUser | null>;
  listUsers(orgId: string): Promise<UserProfile[]>;
  createUser(
    actor: SessionUser,
    input: { name: string; email: string; role: UserRole; canExport: boolean; password: string }
  ): Promise<UserProfile>;
  updateUser(
    actor: SessionUser,
    targetUserId: string,
    input: { role?: UserRole; active?: boolean; canExport?: boolean; name?: string; reason: string }
  ): Promise<UserProfile>;

  // Organization & Categories
  getOrganization(orgId: string): Promise<Organization>;
  updateOrganizationPreferences(
    actor: SessionUser,
    preferences: OrganizationPreferences
  ): Promise<Organization>;
  listCategories(orgId: string, includeInactive?: boolean): Promise<VendorCategory[]>;
  createCategory(actor: SessionUser, name: string): Promise<VendorCategory>;
  toggleCategory(actor: SessionUser, categoryId: string, active: boolean): Promise<VendorCategory>;

  // Vendors & Opening Balances
  listVendors(orgId: string, params: VendorFilterParams): Promise<PaginatedResult<VendorSummary>>;
  findPotentialDuplicateVendors(
    orgId: string,
    name: string,
    phone?: string | null,
    excludeVendorId?: string
  ): Promise<Vendor[]>;
  getVendorSummary(orgId: string, vendorId: string): Promise<VendorSummary | null>;
  getVendorOpeningBalance(orgId: string, vendorId: string): Promise<OpeningBalance | null>;
  createVendor(actor: SessionUser, input: CreateVendorInput): Promise<VendorSummary>;
  updateVendor(actor: SessionUser, vendorId: string, input: UpdateVendorInput): Promise<VendorSummary>;
  upsertOpeningBalance(
    actor: SessionUser,
    input: {
      vendorId: string;
      amountPaisa: number;
      balanceType: BalanceType;
      effectiveDate: string;
      note?: string | null;
      reason?: string | null;
    }
  ): Promise<OpeningBalance>;

  // Purchase Orders (Optional)
  listPurchaseOrders(
    orgId: string,
    filterOrVendorId?: string | POFilterParams
  ): Promise<PurchaseOrder[]>;
  getPurchaseOrder(orgId: string, poId: string): Promise<PurchaseOrder | null>;
  getPurchaseOrderDetail(orgId: string, poId: string): Promise<PurchaseOrderDetail | null>;
  createPurchaseOrder(actor: SessionUser, input: CreatePOInput): Promise<PurchaseOrder>;
  updatePurchaseOrder(actor: SessionUser, poId: string, input: UpdatePOInput): Promise<PurchaseOrderDetail>;
  receivePurchaseOrderGoods(
    actor: SessionUser,
    poId: string,
    input: ReceivePOInput
  ): Promise<{ purchaseOrder: PurchaseOrderDetail; receipt: PurchaseOrderReceipt }>;
  cancelPurchaseOrder(actor: SessionUser, poId: string, reason: string): Promise<PurchaseOrderDetail>;

  // Purchase Bills
  listBills(orgId: string, params: BillFilterParams): Promise<PaginatedResult<PurchaseBill>>;
  getBill(orgId: string, billId: string): Promise<PurchaseBill | null>;
  getUnpaidBillsForVendor(orgId: string, vendorId: string): Promise<PurchaseBill[]>;
  createPurchaseBill(actor: SessionUser, input: CreateBillInput): Promise<PurchaseBill>;
  updatePurchaseBill(actor: SessionUser, billId: string, input: UpdateBillInput): Promise<PurchaseBill>;
  voidPurchaseBill(actor: SessionUser, billId: string, reason: string): Promise<PurchaseBill>;

  // Payments & Allocations
  listPayments(orgId: string, params: PaymentFilterParams): Promise<PaginatedResult<Payment>>;
  getPayment(orgId: string, paymentId: string): Promise<Payment | null>;
  createPayment(actor: SessionUser, input: CreatePaymentInput): Promise<Payment>;
  updatePaymentAllocations(
    actor: SessionUser,
    paymentId: string,
    input: { allocations: { purchaseBillId: string; allocatedPaisa: number }[]; reason: string }
  ): Promise<Payment>;
  voidPayment(actor: SessionUser, paymentId: string, reason: string): Promise<Payment>;

  // Vendor Ledger & Statements
  getVendorLedger(
    orgId: string,
    vendorId: string,
    dateFrom?: string,
    dateTo?: string
  ): Promise<{
    openingCarryForwardPaisa: number;
    closingBalancePaisa: number;
    entries: LedgerEntry[];
  }>;

  // Dashboard & Reports
  getDashboardStats(orgId: string, dateFrom?: string, dateTo?: string): Promise<DashboardStats>;
  getAgingReport(orgId: string, asOfDate?: string): Promise<AgingReportRow[]>;

  // Attachments
  createAttachmentRecord(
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
  ): Promise<AttachmentRecord>;
  getAttachment(orgId: string, attachmentId: string): Promise<AttachmentRecord | null>;
  getAttachmentBlob(orgId: string, attachmentId: string): Promise<Buffer | null>;
  listVendorDocuments(orgId: string, vendorId: string): Promise<AttachmentRecord[]>;
  linkAttachmentToEntity(
    actor: SessionUser,
    attachmentId: string,
    entityType: "purchase_bill" | "payment",
    entityId: string
  ): Promise<void>;

  // Audit Logs
  listAuditLogs(orgId: string, params: AuditFilterParams): Promise<PaginatedResult<AuditLogEntry>>;
  recordAuditEvent(
    actor: SessionUser,
    action: string,
    entityType: string,
    entityId: string | null,
    beforeData: unknown,
    afterData: unknown,
    reason?: string | null
  ): Promise<void>;

  // Exports & Backups & Demo Reset
  getAllExportDataset(
    orgId: string,
    filters?: {
      vendorId?: string;
      categoryId?: string;
      paymentStatus?: "unpaid" | "partial" | "paid" | "all";
      status?: "posted" | "voided" | "all";
      method?: PaymentMethod | "all";
      search?: string;
      dateFrom?: string;
      dateTo?: string;
    }
  ): Promise<{
    organization: Organization;
    categories: VendorCategory[];
    vendors: VendorSummary[];
    openingBalances: OpeningBalance[];
    bills: PurchaseBill[];
    items: (PurchaseBill["items"] extends (infer U)[] | undefined ? U & { billInternalRef: string; vendorName: string } : never)[];
    payments: Payment[];
    allocations: (NonNullable<Payment["allocations"]>[number] & { voucherNumber: string; vendorName: string })[];
    ledgerEntries: (LedgerEntry & { vendorName: string })[];
  }>;
  listBackups(orgId: string): Promise<BackupRecord[]>;
  createBackup(actor: SessionUser, note?: string): Promise<BackupRecord>;
  getBackupRecord(orgId: string, backupId: string): Promise<BackupRecord | null>;
  getBackupBlob(orgId: string, backupId: string): Promise<Buffer | null>;
  restoreBackup(actor: SessionUser, backupId: string, reason: string): Promise<BackupRecord>;
  resetDemoData(actor: SessionUser): Promise<void>;
}

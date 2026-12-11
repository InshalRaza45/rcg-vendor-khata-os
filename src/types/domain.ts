export type DataMode = "local" | "postgres" | "supabase";
export type UserRole = "admin" | "accountant";

export type VendorStatus = "active" | "inactive";
export type BalanceType = "payable" | "advance";
export type BillMode = "simple" | "itemized";
export type BillStatus = "posted" | "voided";
export type ItemUnit = "m" | "kg" | "pcs" | "yard" | "other";
export type PaymentMethod = "Cash" | "Bank Transfer" | "Cheque" | "Online/Other";
export type PaymentStatus = "posted" | "voided";
export type POStatus = "open" | "partial" | "fulfilled" | "cancelled";

export type LedgerEntryType =
  | "opening_balance"
  | "purchase_bill"
  | "payment"
  | "reversal"
  | "adjustment";

export type LedgerSourceType = "opening_balance" | "purchase_bill" | "payment";

export interface OrganizationPreferences {
  debitLabel: string;
  creditLabel: string;
  allowMultipleCategoriesPerVendor: boolean;
  requireVendorBillNumber: boolean;
  enablePurchaseOrders: boolean;
  autoAllocateOldestFirst: boolean;
  agingThresholds: [number, number, number];
  receiptHeaderNote: string;
  openingBalanceFormat: "signed_with_type" | "separate_columns";
  simulatedCloudBackupEnabled: boolean;
  backupRetentionDays: number;
}

export interface Organization {
  id: string;
  name: string;
  currency: string;
  timezone: string;
  preferences: OrganizationPreferences;
}

export interface UserProfile {
  id: string;
  organizationId: string;
  name: string;
  email: string;
  role: UserRole;
  active: boolean;
  canExport: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface SessionUser {
  id: string;
  organizationId: string;
  name: string;
  email: string;
  role: UserRole;
  canExport: boolean;
  active: boolean;
}

export interface VendorCategory {
  id: string;
  organizationId: string;
  name: string;
  slug: string;
  active: boolean;
  sortOrder: number;
  isDemo: boolean;
}

export interface OpeningBalance {
  id: string;
  organizationId: string;
  vendorId: string;
  amountPaisa: number;
  balanceType: BalanceType;
  effectiveDate: string;
  note: string | null;
  isDemo: boolean;
  enteredBy: string | null;
  enteredByName?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface Vendor {
  id: string;
  organizationId: string;
  name: string;
  phone: string | null;
  company: string | null;
  address: string | null;
  notes: string | null;
  status: VendorStatus;
  isDemo: boolean;
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
  categories: VendorCategory[];
}

export interface VendorSummary extends Vendor {
  openingBalancePaisa: number; // signed: + payable, - advance
  totalPurchasesPaisa: number;
  totalPaymentsPaisa: number;
  currentBalancePaisa: number; // signed: + payable, - advance
  unpaidBillsCount: number;
  unpaidBillsTotalPaisa: number;
  unallocatedAdvancePaisa: number;
  latestTransactionDate: string | null;
}

export interface PurchaseItem {
  id: string;
  billId: string;
  description: string;
  categoryId: string;
  categoryName?: string;
  quantity: number;
  unit: ItemUnit;
  ratePaisa: number;
  lineTotalPaisa: number;
  poItemId: string | null;
}

export interface PurchaseBill {
  id: string;
  organizationId: string;
  vendorId: string;
  vendorName?: string;
  vendorBillNumber: string | null;
  internalRef: string;
  billDate: string;
  receivedDate: string | null;
  totalPaisa: number;
  allocatedPaisa: number;
  remainingPaisa: number;
  mode: BillMode;
  primaryCategoryId: string | null;
  primaryCategoryName?: string | null;
  poId: string | null;
  poNumber?: string | null;
  status: BillStatus;
  notes: string | null;
  attachmentId: string | null;
  attachmentFileName?: string | null;
  voidReason: string | null;
  voidedAt: string | null;
  voidedBy: string | null;
  isDemo: boolean;
  enteredBy: string | null;
  enteredByName?: string;
  createdAt: string;
  items?: PurchaseItem[];
}

export interface PaymentAllocation {
  id: string;
  organizationId: string;
  paymentId: string;
  purchaseBillId: string | null;
  billInternalRef?: string | null;
  vendorBillNumber?: string | null;
  billDate?: string | null;
  allocatedPaisa: number;
  status: "active" | "voided";
  createdAt: string;
}

export interface Payment {
  id: string;
  organizationId: string;
  vendorId: string;
  vendorName?: string;
  voucherNumber: string;
  paymentDate: string;
  amountPaisa: number;
  allocatedToBillsPaisa: number;
  unallocatedAdvancePaisa: number;
  method: PaymentMethod;
  reference: string | null;
  notes: string | null;
  attachmentId: string | null;
  attachmentFileName?: string | null;
  status: PaymentStatus;
  voidReason: string | null;
  voidedAt: string | null;
  voidedBy: string | null;
  isDemo: boolean;
  enteredBy: string | null;
  enteredByName?: string;
  createdAt: string;
  allocations?: PaymentAllocation[];
}

export interface LedgerEntry {
  id: string;
  organizationId: string;
  vendorId: string;
  entryType: LedgerEntryType;
  sourceType: LedgerSourceType;
  sourceId: string;
  referenceCode: string;
  debitPaisa: number;
  creditPaisa: number;
  entryDate: string;
  description: string;
  enteredBy: string | null;
  enteredByName: string;
  isDemo: boolean;
  createdAt: string;
  runningBalancePaisa: number;
  balanceDirection: "payable" | "advance" | "settled";
}

export interface PurchaseOrderItem {
  id: string;
  poId: string;
  description: string;
  categoryId: string | null;
  categoryName?: string | null;
  orderedQty: number;
  receivedQty?: number;
  unit: ItemUnit;
  estimatedRatePaisa: number;
}

export interface PurchaseOrder {
  id: string;
  organizationId: string;
  vendorId: string;
  vendorName?: string;
  poNumber: string;
  orderDate: string;
  expectedDate: string | null;
  status: POStatus;
  notes: string | null;
  isDemo: boolean;
  enteredBy: string | null;
  enteredByName?: string;
  createdAt: string;
  updatedAt: string;
  items?: PurchaseOrderItem[];
}

export interface PurchaseOrderReceiptItem {
  id: string;
  receiptId: string;
  poItemId: string;
  description: string;
  unit: ItemUnit;
  receivedQty: number;
}

export interface PurchaseOrderReceipt {
  id: string;
  organizationId: string;
  poId: string;
  receiptNumber: string;
  receivedDate: string;
  reference: string | null;
  notes: string | null;
  overReceiptApproved: boolean;
  overReceiptReason: string | null;
  enteredBy: string | null;
  enteredByName: string;
  createdAt: string;
  items: PurchaseOrderReceiptItem[];
}

export interface PurchaseOrderBillDelivery {
  billId: string;
  internalRef: string;
  vendorBillNumber: string | null;
  billDate: string;
  receivedDate: string | null;
  poItemId: string;
  description: string;
  unit: ItemUnit;
  quantity: number;
  enteredByName: string;
}

export interface PurchaseOrderDetail extends PurchaseOrder {
  items: PurchaseOrderItem[];
  receipts: PurchaseOrderReceipt[];
  billDeliveries: PurchaseOrderBillDelivery[];
}

export interface AttachmentRecord {
  id: string;
  organizationId: string;
  entityType: "purchase_bill" | "payment" | "vendor";
  entityId: string;
  storagePath: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  uploadedBy: string | null;
  createdAt: string;
}

export interface AuditLogEntry {
  id: string;
  organizationId: string;
  actorId: string | null;
  actorName: string;
  actorRole: string;
  action: string;
  entityType: string;
  entityId: string | null;
  beforeJson: string | null;
  afterJson: string | null;
  reason: string | null;
  timestamp: string;
}

export interface BackupRecord {
  id: string;
  organizationId: string;
  backupType: "local_snapshot" | "simulated_cloud_daily";
  status: "success" | "failed";
  filePath: string | null;
  sizeBytes: number;
  recordCountsJson: string | null;
  createdBy: string | null;
  createdByName: string;
  note: string | null;
  isSimulated: boolean;
  createdAt: string;
}

export interface DashboardStats {
  allTimeTotalPayablePaisa: number;
  allTimeTotalAdvancePaisa: number;
  allTimeActiveVendors: number;
  allTimeOverduePayablesPaisa: number;
  periodPurchasesPaisa: number;
  periodPaymentsPaisa: number;
  periodBillCount: number;
  periodPaymentCount: number;
  hasDemoData: boolean;
  categoryBreakdown: {
    categoryId: string;
    categoryName: string;
    totalPaisa: number;
    billCount: number;
  }[];
  monthlyTrend: {
    month: string;
    label: string;
    purchasesPaisa: number;
    paymentsPaisa: number;
  }[];
  topVendorsByPurchase: {
    vendorId: string;
    vendorName: string;
    purchasesPaisa: number;
    outstandingPaisa: number;
  }[];
  highestOutstandingVendors: {
    vendorId: string;
    vendorName: string;
    categories: string[];
    balancePaisa: number;
  }[];
  agingBuckets: {
    bucket: "0-30" | "31-60" | "61-90" | "90+";
    label: string;
    amountPaisa: number;
    billCount: number;
  }[];
  recentPurchases: PurchaseBill[];
  recentPayments: Payment[];
}

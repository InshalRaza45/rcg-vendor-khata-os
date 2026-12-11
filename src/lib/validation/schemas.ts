import { z } from "zod";

export const loginSchema = z.object({
  email: z.string().trim().email("Enter a valid email address"),
  password: z.string().min(6, "Password must be at least 6 characters"),
});

export const vendorCreateSchema = z.object({
  name: z.string().trim().min(2, "Vendor name is required (min 2 chars)").max(120),
  phone: z.string().trim().max(40).optional().nullable(),
  company: z.string().trim().max(120).optional().nullable(),
  address: z.string().trim().max(300).optional().nullable(),
  notes: z.string().trim().max(1000).optional().nullable(),
  status: z.enum(["active", "inactive"]).default("active"),
  categoryIds: z.array(z.string().min(1)).min(1, "Select at least one category"),
  openingBalance: z
    .object({
      amount: z.coerce.number().min(0, "Opening balance cannot be negative"),
      balanceType: z.enum(["payable", "advance"]),
      effectiveDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD date"),
      note: z.string().trim().max(300).optional().nullable(),
    })
    .optional()
    .nullable(),
});

export const vendorUpdateSchema = z.object({
  name: z.string().trim().min(2, "Vendor name is required").max(120),
  phone: z.string().trim().max(40).optional().nullable(),
  company: z.string().trim().max(120).optional().nullable(),
  address: z.string().trim().max(300).optional().nullable(),
  notes: z.string().trim().max(1000).optional().nullable(),
  status: z.enum(["active", "inactive"]),
  categoryIds: z.array(z.string().min(1)).min(1, "Select at least one category"),
});

export const openingBalanceUpsertSchema = z.object({
  vendorId: z.string().min(1),
  amount: z.coerce.number().min(0, "Amount cannot be negative"),
  balanceType: z.enum(["payable", "advance"]),
  effectiveDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD date"),
  note: z.string().trim().max(300).optional().nullable(),
  reason: z.string().trim().max(300).optional().nullable(),
});

export const purchaseItemInputSchema = z.object({
  description: z.string().trim().min(1, "Item description is required").max(200),
  categoryId: z.string().min(1, "Category is required"),
  quantity: z.coerce
    .number()
    .finite("Quantity must be a valid number")
    .positive("Quantity must be greater than zero")
    .max(1_000_000_000, "Quantity exceeds maximum allowed limit"),
  unit: z.enum(["m", "kg", "pcs", "yard", "other"]),
  rate: z.coerce
    .number()
    .finite("Rate must be a valid number")
    .min(0, "Rate cannot be negative"),
  poItemId: z.string().optional().nullable(),
});

export const purchaseBillCreateSchema = z
  .object({
    vendorId: z.string().min(1, "Select a vendor"),
    vendorBillNumber: z.string().trim().max(80).optional().nullable(),
    billDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Valid bill date is required"),
    receivedDate: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .optional()
      .nullable()
      .or(z.literal("")),
    mode: z.enum(["simple", "itemized"]),
    totalAmount: z.coerce.number().optional(),
    primaryCategoryId: z.string().optional().nullable(),
    poId: z.string().optional().nullable(),
    notes: z.string().trim().max(1000).optional().nullable(),
    attachmentId: z.string().optional().nullable(),
    items: z.array(purchaseItemInputSchema).optional(),
  })
  .superRefine((data, ctx) => {
    if (data.mode === "simple") {
      if (!data.totalAmount || data.totalAmount <= 0) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["totalAmount"],
          message: "Total bill amount must be greater than zero",
        });
      }
      if (!data.primaryCategoryId) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["primaryCategoryId"],
          message: "Select a category for simple bill analytics",
        });
      }
    } else {
      if (!data.items || data.items.length === 0) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["items"],
          message: "Add at least one item row for an itemized bill",
        });
      }
    }
  });

export const purchaseBillUpdateSchema = z
  .object({
    vendorBillNumber: z.string().trim().max(80).optional().nullable(),
    billDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Valid bill date is required"),
    receivedDate: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .optional()
      .nullable()
      .or(z.literal("")),
    mode: z.enum(["simple", "itemized"]),
    totalAmount: z.coerce.number().optional(),
    primaryCategoryId: z.string().optional().nullable(),
    poId: z.string().optional().nullable(),
    notes: z.string().trim().max(1000).optional().nullable(),
    attachmentId: z.string().optional().nullable(),
    items: z.array(purchaseItemInputSchema).optional(),
    reason: z.string().trim().min(5, "Provide a clear reason for editing (min 5 characters)").max(500),
  })
  .superRefine((data, ctx) => {
    if (data.mode === "simple") {
      if (!data.totalAmount || data.totalAmount <= 0) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["totalAmount"],
          message: "Total bill amount must be greater than zero",
        });
      }
      if (!data.primaryCategoryId) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["primaryCategoryId"],
          message: "Select a category for simple bill analytics",
        });
      }
    } else if (!data.items || data.items.length === 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["items"],
        message: "Add at least one item row for an itemized bill",
      });
    }
  });

export const paymentAllocationInputSchema = z.object({
  purchaseBillId: z.string().min(1),
  allocatedAmount: z.coerce.number().positive("Allocated amount must be > 0"),
});

export const paymentCreateSchema = z.object({
  vendorId: z.string().min(1, "Select a vendor"),
  paymentDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Valid payment date is required"),
  amount: z.coerce.number().positive("Payment amount must be greater than zero"),
  method: z.enum(["Cash", "Bank Transfer", "Cheque", "Online/Other"]),
  reference: z.string().trim().max(120).optional().nullable(),
  notes: z.string().trim().max(1000).optional().nullable(),
  attachmentId: z.string().optional().nullable(),
  allocations: z.array(paymentAllocationInputSchema).default([]),
});

export const paymentAllocationUpdateSchema = z.object({
  allocations: z.array(paymentAllocationInputSchema).default([]),
  reason: z.string().trim().min(5, "Provide a clear reason (min 5 characters)").max(500),
});

export const voidTransactionSchema = z.object({
  reason: z.string().trim().min(5, "Provide a clear reason (min 5 characters)").max(500),
});

export const purchaseOrderCreateSchema = z.object({
  vendorId: z.string().min(1, "Select a vendor"),
  poNumber: z.string().trim().min(2, "PO number is required").max(60).optional(),
  orderDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Valid order date is required"),
  expectedDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional()
    .nullable()
    .or(z.literal("")),
  notes: z.string().trim().max(1000).optional().nullable(),
  items: z
    .array(
      z.object({
        description: z.string().trim().min(1, "Description required").max(200),
        categoryId: z.string().optional().nullable(),
        orderedQty: z.coerce.number().finite().positive("Ordered qty must be > 0"),
        unit: z.enum(["m", "kg", "pcs", "yard", "other"]),
        estimatedRate: z.coerce.number().finite().min(0).default(0),
      })
    )
    .min(1, "Add at least one PO item"),
});

export const purchaseOrderUpdateSchema = z.object({
  orderDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Valid order date is required"),
  expectedDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional()
    .nullable()
    .or(z.literal("")),
  notes: z.string().trim().max(1000).optional().nullable(),
  reason: z.string().trim().min(5, "Provide an edit reason (min 5 chars)").max(500),
  items: z
    .array(
      z.object({
        id: z.string().optional(),
        description: z.string().trim().min(1, "Description required").max(200),
        categoryId: z.string().optional().nullable(),
        orderedQty: z.coerce.number().finite().positive("Ordered qty must be > 0"),
        unit: z.enum(["m", "kg", "pcs", "yard", "other"]),
        estimatedRate: z.coerce.number().finite().min(0).default(0),
      })
    )
    .min(1, "PO must have at least one item"),
});

export const purchaseOrderReceiveSchema = z.object({
  receivedDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Valid receiving date is required"),
  reference: z.string().trim().max(120).optional().nullable(),
  notes: z.string().trim().max(1000).optional().nullable(),
  overReceiptApproved: z.boolean().default(false),
  overReceiptReason: z.string().trim().max(500).optional().nullable(),
  items: z
    .array(
      z.object({
        poItemId: z.string().min(1),
        receivedQty: z.coerce.number().finite().positive("Received quantity must be > 0"),
      })
    )
    .min(1, "Enter received quantity for at least one item"),
});

export const purchaseOrderCancelSchema = z.object({
  reason: z.string().trim().min(5, "Provide a cancellation reason (min 5 chars)").max(500),
});

export const userCreateSchema = z.object({
  name: z.string().trim().min(2).max(100),
  email: z.string().trim().email(),
  role: z.enum(["admin", "accountant"]),
  canExport: z.boolean().default(true),
  password: z.string().min(8, "Password must be at least 8 characters"),
});

export const userUpdateSchema = z.object({
  role: z.enum(["admin", "accountant"]).optional(),
  active: z.boolean().optional(),
  canExport: z.boolean().optional(),
  name: z.string().trim().min(2).max(100).optional(),
  reason: z.string().trim().min(3, "Reason is required for permission changes").max(300),
});

export const categoryCreateSchema = z.object({
  name: z.string().trim().min(2).max(60),
});

export const organizationPreferencesSchema = z.object({
  debitLabel: z.string().trim().min(2).max(40),
  creditLabel: z.string().trim().min(2).max(40),
  allowMultipleCategoriesPerVendor: z.boolean(),
  requireVendorBillNumber: z.boolean(),
  enablePurchaseOrders: z.boolean(),
  autoAllocateOldestFirst: z.boolean(),
  agingThresholds: z.tuple([
    z.coerce.number().int().positive(),
    z.coerce.number().int().positive(),
    z.coerce.number().int().positive(),
  ]),
  receiptHeaderNote: z.string().trim().max(200),
  openingBalanceFormat: z.enum(["signed_with_type", "separate_columns"]),
  simulatedCloudBackupEnabled: z.boolean(),
  backupRetentionDays: z.coerce.number().int().min(1).max(365),
});

export const restoreConfirmationSchema = z.object({
  backupId: z.string().min(1),
  confirmationPhrase: z.literal("RESTORE RCG DATA", {
    errorMap: () => ({ message: 'Type "RESTORE RCG DATA" exactly to confirm' }),
  }),
  reason: z.string().trim().min(5, "Provide a restore reason").max(300),
});

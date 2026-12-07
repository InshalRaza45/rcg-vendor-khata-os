# RCG Purchasing & Vendor Khata OS (Demo v1.0)

A focused, database-backed factory purchasing and vendor khata (running ledger) web application built with **Next.js App Router, TypeScript, Tailwind CSS, Recharts, TanStack Table, ExcelJS, PDFKit**, and a modular repository layer supporting **Local SQLite Demo Mode** and **Supabase PostgreSQL / Auth / Storage**.

> **Important Distinction (Demo vs Production):**
> Out of the box, without Supabase credentials configured, the app runs in **`DEMO / LOCAL MODE`** backed by a local server-side SQLite database (`.data/rcg_khata_demo.sqlite`) and local private file storage (`.data/attachments/`). Every seeded vendor, bill, and payment is fictional and marked `DEMO DATA`. Offsite daily cloud backups are **SIMULATED** in local demo mode (while local full ZIP snapshots are real). Never treat local demo persistence as production cloud storage.

---

## Core Features Implemented

- **Vendor Directory & Profile (`/vendors`, `/vendors/[id]`):**
  - Search by name, phone, or company; filter by configurable category (`Fabric`, `Thread`, `Buttons`, `Embroidery`, `Badges`, `Other`) and Active/Inactive status.
  - Live duplicate vendor detection warning when adding/editing.
  - 6-tab Vendor Profile: `Overview`, `Khata Ledger`, `Purchases`, `Payments`, `Documents`, `Activity`.
  - Manual **Opening Balance** (`Payable` or `Vendor Advance`) with effective date and note; adjustments append auditable adjustment rows rather than overwriting history.
- **Purchase Entry & Register (`/purchases`):**
  - **Simple Bill** (total amount + category) OR **Itemized Bill** (multiple rows with description, category, quantity, unit `m/kg/pcs/yard/other`, rate, auto-calculated line & bill totals).
  - Optional **Vendor Bill Number** and optional **Purchase Order** link (PO is never mandatory for a delivered bill).
  - Optional private attachment (photo/PDF up to 10 MB) served only via short-lived HMAC-signed URLs.
  - Atomic database transaction posts bill + items + ledger entry together.
  - Corrections use **Void / Reversal** with mandatory reason, appending a reversal ledger row and audit log entry (never silently deleting or overwriting posted records).
- **Payment Entry, Allocations & Printable Vouchers (`/payments`):**
  - Methods: `Cash`, `Bank Transfer`, `Cheque`, `Online/Other`.
  - Displays unpaid bills for the selected vendor with original, paid, and remaining amounts.
  - Supports single-bill payment, multi-bill split allocation, oldest-first auto-allocate helper, and unallocated **On-Account Vendor Advance**.
  - Strict validation: allocations cannot exceed payment amount or individual bill outstanding.
  - Clearly labels overpayments / advances as **Vendor Advance / Credit** (never an unexplained negative payable).
  - Generates printable **PDF Payment Voucher** (`GET /api/payments/[id]/voucher`).
- **Optional Purchase Orders (`/purchase-orders`):**
  - Can be enabled/disabled in Admin Settings; shows ordered vs received quantities when linked to bills without blocking direct bill entry.
- **Dashboard & Reports (`/dashboard`, `/reports`):**
  - Date range filters clearly separating **All-Time Totals** from **Selected-Period Totals**.
  - Category-wise purchasing analytics, monthly Purchases vs Payments trend, top vendors, highest outstanding vendors, and unpaid bill **Aging Report** (`0–30`, `31–60`, `61–90`, `90+` days).
  - Vendor Outstanding & Vendor Statement views with PDF/XLSX/CSV export.
- **Export & Backup Center (`/export-backup`):**
  - One-click **"Export All Data"** 8-sheet XLSX workbook (`Vendors`, `Opening Balances`, `Purchases`, `Purchase Items`, `Payments`, `Allocations`, `Ledger`, `Categories`).
  - CSV exports and PDF statements/reports with PKR formatting, `Asia/Karachi` timestamps, and filter headers.
  - Real local **ZIP Backup Snapshot** (SQLite DB + private attachments) and Admin-only **Safe Restore** requiring exact confirmation phrase `"RESTORE RCG DATA"` + reason (automatically taking a pre-restore safety snapshot first).
  - Simulated daily cloud backup status clearly labeled `SIMULATED`.
- **RBAC, Security & Admin Controls (`/activity-log`, `/settings`):**
  - Server-side session cookies (HMAC-SHA256 signed HTTP-only) and `scrypt`-hashed passwords.
  - Server-enforced Admin vs Accountant permissions: Accountants cannot access user management, organization settings, audit log, or backup/restore.
  - Configurable Admin Settings (Section 15): debit/credit terminology, single vs multiple categories per vendor, mandatory bill number toggle, optional PO module toggle, aging thresholds, receipt header note, and user/category management.

---

## Local Development Setup

### Prerequisites
- Node.js **22+** or **24+** (tested on Node `v24.12.0` with built-in `node:sqlite`)
- npm **10+**

### 1. Install Dependencies
```bash
npm install
```

### 2. Configure Environment (Optional for Local Demo)
Copy `.env.example` to `.env.local` and set strong random secrets for `APP_SESSION_SECRET` and `ATTACHMENT_SIGNING_SECRET`:
```bash
cp .env.example .env.local
```
*(In `DATA_MODE=local`, if `.env.local` is omitted, the app auto-generates local runtime secrets in `.data/.dev-secrets.json`.)*

### 3. Seed Demo Data
```bash
npm run db:seed
```
This creates `.data/rcg_khata_demo.sqlite` with 10 fictional RCG vendors across categories, opening balances, 34 purchase bills spanning 7+ months, 22 payments (full, partial, split, and vendor advances), 3 optional POs, and demo user accounts.

### 4. Run Development Server
```bash
npm run dev
```
Open `http://localhost:3000` in your browser.

### Local Demo Login Credentials (Development / Demo Only)
> **WARNING:** These credentials are for **LOCAL DEMO MODE ONLY**. Never use demo passwords in production.
- **Admin / Owner:** `admin@rcg-demo.local` / `RcgAdmin!Demo2026`
- **Accountant:** `accountant@rcg-demo.local` / `RcgAcct!Demo2026`

*(You can override these defaults via `DEMO_ADMIN_PASSWORD` / `DEMO_ACCOUNTANT_PASSWORD` before seeding, or click the quick-fill buttons on `/login` in local demo mode.)*

---

## Testing & Verification

### Unit & Integration Tests (Vitest)
```bash
npm test
```
Covers integer paisa arithmetic, line/bill totals, split allocation validation, running ledger calculations, aging buckets, full SQLite transactional workflows, RBAC enforcement, multi-sheet XLSX/CSV/PDF export reconciliation, and backup/restore rollback.

### Production Build
```bash
npm run build
npm run start
```

### Sample Export & Reconciliation Check
```bash
npm run export:sample
```

### End-to-End Tests (Playwright)
Install Playwright browsers once (`npx playwright install chromium`), build the app (`npm run build`), then run:
```bash
npm run test:e2e
```

---

## Connecting Supabase (Production PostgreSQL / Auth / Storage)

1. Create a Supabase project and run the SQL migrations in order:
   - `supabase/migrations/001_initial_schema.sql`
   - `supabase/migrations/002_rls_policies.sql`
2. Create a private Storage bucket named `rcg-private-attachments`.
3. Update `.env.local` (or Vercel Environment Variables):
   ```env
   DATA_MODE=supabase
   DEMO_MODE=false
   NEXT_PUBLIC_SUPABASE_URL=https://your-project-ref.supabase.co
   NEXT_PUBLIC_SUPABASE_ANON_KEY=your-anon-key
   SUPABASE_SERVICE_ROLE_KEY=your-service-role-key
   APP_SESSION_SECRET=strong-random-32-char-secret
   ATTACHMENT_SIGNING_SECRET=strong-random-32-char-secret
   ```
4. Complete the transactional RPC methods in `src/lib/db/adapters/supabase-adapter.ts` (see Known Limitations below) before production cutover.

## Deploying to Vercel
1. Push the repository (without `.env*` or `.data/`) to GitHub.
2. Import the repo in Vercel and set the environment variables above.
3. Ensure Supabase credentials and PostgreSQL RPCs are active before switching `DATA_MODE=supabase`.

---

## Known Limitations (Demo v1.0)
- **Supabase Adapter RPCs:** `supabase/migrations/001_initial_schema.sql` and `002_rls_policies.sql` define the full PostgreSQL schema and Row Level Security policies, and `SupabaseRepository` wires auth/org/categories, while full multi-table transactional RPCs in `supabase-adapter.ts` require deploying corresponding PL/pgSQL RPC functions to Supabase before running `DATA_MODE=supabase` in production.
- **Cloud Scheduled Backups:** In local demo mode, the daily cloud backup status is **SIMULATED** (`isSimulated = true`). Real offsite daily backups require Supabase PITR / `pg_dump` cron in production.
- **Local SQLite Concurrency:** Local demo mode uses Node 24's built-in `node:sqlite` (`DatabaseSync`, marked experimental by Node.js) for zero-setup single-instance demo validation; production multi-user deployments must use PostgreSQL.
- **Out-of-Scope Modules (Intentionally Excluded per v1 Spec):** Purchase returns/refunds, stock/inventory management, payroll, sales invoicing, tax filing, bank/payment gateway integrations, WhatsApp sending, and vendor portal.

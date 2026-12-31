# Neraca

Neraca is a modern Web POS (Point of Sale) and retail management system built with a **modular monolith architecture** using Laravel, PostgreSQL, and React.

Designed for multi-tenant and multi-outlet businesses (such as retail stores, cafes, canteens, and cooperatives), Neraca allows each outlet to activate only the modules it needs via dynamic module configurations.

---

## Table of Contents

- [Overview](#overview)
- [Tech Stack](#tech-stack)
- [Repository Structure](#repository-structure)
- [Getting Started](#getting-started)
  - [Prerequisites](#prerequisites)
  - [Backend Setup (Docker)](#backend-setup-docker)
  - [Frontend Setup (Vite)](#frontend-setup-vite)
- [Module Status & Features](#module-status--features)
- [Frontend Pages](#frontend-pages)
- [API Endpoints](#api-endpoints)
- [Database Schema](#database-schema)
  - [Core](#core)
  - [Catalog](#catalog)
  - [Sales](#sales)
  - [Cash & Shifts](#cash--shifts)
  - [Inventory & Stock Ledger](#inventory--stock-ledger)
  - [Member](#member)
- [Entity Relationship Diagram (ERD)](#entity-relationship-diagram-erd)
- [License](#license)

---

## Overview

Neraca follows core enterprise retail design principles:
- **Append-only Ledgers:** Stock levels, cash drawers, and transactions use audit-friendly movement records without raw destructive mutations.
- **Strict Monetary Precision:** All monetary values are represented as `BIGINT` in Indonesian Rupiah (no floating-point rounding errors).
- **Fractional Quantities:** Unit quantities use `DECIMAL(14,3)` to natively support fractional, weighted, and bulk goods.
- **Snapshot Immutability:** Sales line items snapshot product names, SKUs, unit prices, and unit costs at transaction time to preserve historical reporting accuracy.
- **Idempotency & Offline Sync:** Sales transactions and cashier shifts support client-generated UUIDs for safe retries and future offline operation.
- **Multi-Tenant & Multi-Outlet:** Strict tenant scoping enforced by model traits, with outlet-level isolation across inventory and transactions.

```
Neraca
├── backend/ (Laravel 13 - Modular Monolith)
│   └── app/Modules/
│       ├── Core/        # Tenants, Outlets, Users, RBAC, Settings
│       ├── Catalog/     # Categories, Units, Products, Variants, Barcodes, Prices
│       ├── Sales/       # Transactions, Line Items, Hold Bills, Void, Returns
│       ├── Cash/        # Cash Registers, Shifts, Cash In/Out Movements
│       ├── Inventory/   # Suppliers, Goods Receipts (GRN), Stock Levels, Opnames
│       ├── Member/      # Departments, Member Types, Member Profiles, Wallets
│       ├── Reporting/   # Sales Summaries, Gross Profit, Breakdown Reports
│       ├── Cafe/        # (Planned) Tables, Kitchen Display, Modifiers
│       ├── Canteen/     # (Planned) Canteen-specific ordering & billing
│       └── Koperasi/    # (Planned) Savings, Loans & Member Payroll deductions
└── frontend/ (React 19 + TypeScript + Vite)
    └── src/
        ├── features/    # Auth, Dashboard, POS, Shift, Catalog, Inventory
        ├── components/  # Layout, Brand, Shared UI
        └── stores/      # Zustand state stores (Auth, Cart)
```

---

## Tech Stack

### Backend

| Component | Technology | Version |
|---|---|---|
| Language | PHP | 8.4 / 8.3 |
| Framework | Laravel | 13.x |
| Database | PostgreSQL | 16 (Alpine) |
| Cache & Queue | Redis | Alpine |
| Web Server | Nginx | Alpine |
| API Authentication | Laravel Sanctum | 4.x |
| Role & Permission | Spatie Laravel Permission | 8.x |
| Audit Trail | Spatie Laravel Activitylog | 5.x |

### Frontend

| Component | Technology |
|---|---|
| Framework & Language | React 19 + TypeScript |
| Build Tool | Vite |
| Styling | Tailwind CSS v4 + Poppins Typography |
| Icons | Lucide React |
| State Management | Zustand |
| Server State & Caching | TanStack React Query v5 |
| Routing | React Router DOM v7 |
| Form Validation | React Hook Form + Zod |
| HTTP Client | Axios (with auto token injection) |

### Infrastructure

| Component | Choice |
|---|---|
| Containerization | Docker & Docker Compose |
| Environments | Local, Staging, Production |

---

## Repository Structure

```
Neraca/
├── backend/                       # Laravel backend application
│   ├── app/
│   │   ├── Models/
│   │   └── Modules/               # Self-contained domain modules
│   ├── config/                    # Configuration (CORS, Sanctum, Permission, etc.)
│   ├── database/
│   │   ├── migrations/            # Database schema migrations
│   │   └── seeders/               # Demo & master seeders (CoreSeeder, CatalogSeeder)
│   └── routes/
│       └── api.php                # API route definitions
├── frontend/                      # React SPA application
│   ├── src/
│   │   ├── components/            # MainLayout, NeracaLogo, etc.
│   │   ├── features/              # Modular UI pages & feature components
│   │   │   ├── auth/              # LoginPage
│   │   │   ├── catalog/           # CatalogPage (Product Master)
│   │   │   ├── dashboard/         # OverviewPage (Dashboard KPI)
│   │   │   ├── inventory/         # InventoryPage (Stock, GRN, Opname, Supplier)
│   │   │   ├── pos/               # PosPage, ReceiptModal
│   │   │   └── shift/             # ShiftPage
│   │   ├── lib/                   # Axios API instance
│   │   └── stores/                # Zustand stores (authStore, cartStore)
│   ├── package.json
│   └── vite.config.ts
├── docker/                        # Nginx server configs
├── docker-compose.yml             # Local service orchestration
├── Dockerfile
├── .env.example
├── .gitignore
└── README.md
```

---

## Getting Started

### Prerequisites

- Docker & Docker Compose
- Node.js (v20+ recommended) & npm
- Git

### Backend Setup (Docker)

1. **Clone the repository:**
   ```bash
   git clone <repo-url>
   cd Neraca
   ```

2. **Copy environment configuration:**
   ```bash
   cp .env.example .env
   cp backend/.env.example backend/.env
   ```
   *(Ensure DB credentials in `backend/.env` match the PostgreSQL settings in root `.env` / `docker-compose.yml`)*

3. **Start backend services:**
   ```bash
   docker compose up -d
   ```

4. **Generate app key & run migrations:**
   ```bash
   docker compose exec app php artisan key:generate
   docker compose exec app php artisan migrate
   ```

5. **(Optional) Seed demo master data:**
   ```bash
   docker compose exec app php artisan db:seed
   ```
   *Creates demo tenant, outlet, admin (`admin@neraca.test` / `111111`), cashier (`kasir@neraca.test` / `123456`), and sample products.*

The backend API will be available at `http://localhost:8000`.

### Frontend Setup (Vite)
...
```bash
cd frontend
npm install
npm run dev
```

### Running Tests (Backend)
Run the Laravel feature test suite inside the Docker container:

```bash
sudo docker compose exec app php artisan test
```

The feature test suite covers POS sale flows (`PosSaleFlowTest`), void/return manager PIN security (`VoidAndReturnSecurityTest`), shift cash reconciliation (`ShiftReconciliationTest`), RBAC permissions & bulk catalog import (`PermissionAndCatalogImportTest`), member wallet (`MemberWalletTest`), member credit/billing/payroll (`MemberCreditTest`), offline sale sync (`OfflineSyncTest`), purchase orders & receiving (`PurchaseOrderAndReceivingTest`), advanced reporting (`AdvancedReportTest`), cafe modifiers (`CafeModifierTest`), and cafe recipes (`CafeRecipeTest`).

1. **Navigate to the frontend directory & install dependencies:**
   ```bash
   cd frontend
   npm install
   ```

2. **Run the development server:**
   ```bash
   npm run dev
   ```

3. Open your browser at `http://localhost:5173`.

---

## Module Status & Features

| Module | Status | Highlights |
|---|---|---|
| **Core** | ✅ Active | Multi-tenancy, multi-outlet, user credentials & manager/cash drawer PINs, Spatie RBAC & route permission middleware, Sanctum auth, payment methods, taxes, outlet modules, audit logs, real-time activity notifications, and tenant settings. |
| **Catalog** | ✅ Active | Products, multi-variant SKUs, barcodes, base & secondary unit conversions, price lists, promotions, bulk Excel/spreadsheet import, full CRUD API & active POS catalog endpoint. |
| **Sales** | ✅ Active | High-concurrency atomic receipt numbering, cart checkout, multi-tender split payments, Hold Bill (hold, edit, cancel, pay), void sale, sale returns with restocking (guarded by manager PIN), offline sale sync, and cafe modifier/recipe integration. |
| **Cash** | ✅ Active | Cash register assignment, shift open/close with expected vs counted cash variance calculation, shift cash-in / cash-out movement ledger. |
| **Inventory** | ✅ Active | Supplier registry, Purchase Orders (PO), Goods Receipts (GRN) linked to POs with Moving Average Cost (HPP) recalculation, stock levels with reorder point warnings, stock movements ledger, and stock opnames (variance tracking). |
| **Member** | ✅ Active | Departments, Member Types with custom discount rates and credit limits, Member profiles with card codes, member wallet ledger (top-up, POS payment & void/return refund), member credit (kasbon), monthly billing, payroll deductions, and auto discount calculation on checkout. |
| **Reporting** | ✅ Active | Sales summary (turnover, discounts, taxes, returns, COGS, gross profit), product-level sales breakdown, payment method distribution, cashier performance, and advanced sales & member finance reports. |
| **Cafe** | ✅ Active | Product modifier groups/options (`ModifierPickerModal`), product & modifier ingredient recipes with automatic stock deduction on sale and restocking on void/return. |
| **Canteen** | 🔲 Planned | Stall multi-vendor settlement, prepaid canteen balances. |
| **Koperasi** | 🔲 Planned | Savings and loan management, automated payroll deductions. |

---

## Frontend Pages

The frontend application provides an intuitive interface tailored for touchscreens and desktop screens:

1. **Authentication (`/login`)**
   - Secure login with email and password.
   - Saves Bearer token and user profile (including permissions & roles) to local storage.

2. **Dashboard Overview (`/overview`)**
   - Executive dashboard presenting revenue KPIs, transaction volume, gross profits, and quick shortcut actions.

3. **Cashier / POS (`/pos`)**
   - Automatic check for active cashier shifts (prompts shift opening if closed).
   - Fast catalog search and category filtering with instant cart addition.
   - Real-time cart calculations (subtotal, member discounts, taxes, rounding, grand total).
   - Member search / card lookup for automatic tier discounts.
   - **Split & Multi-Payment:** Unified single and split payment validation (Cash, EDC, QRIS, Member Wallet, Member Credit) with payment method breakdown on receipts.
   - **Cafe Modifiers:** Select add-on modifier options and item notes via `ModifierPickerModal`.
   - **Offline Mode & PWA:** Queue transactions in IndexedDB (`OfflineQueueModal`) when offline and automatically sync when back online.
   - **Hold Bills:** Park pending orders with custom notes, retrieve and resume, edit, or cancel hold bills.
   - **Receipt Modal:** Thermal printer receipt layout (optimized for 58mm/80mm paper) with automatic paper cut formatting, payment breakdown, and browser print trigger.

4. **Shift & Cash Drawer (`/shift`)**
   - Open shifts with initial drawer float (modal kas).
   - Record ad-hoc cash-in (e.g. additional float) and cash-out (e.g. petty expense).
   - Close shift with physical cash count and real-time variance calculation.

5. **Product Master (`/catalog`)**
   - Manage categories, measurement units, and product records.
   - Configure products with multiple variant SKUs, barcodes, base units, selling prices, and cost prices.
   - **Bulk Import:** Import products and initial stock in bulk from Excel/spreadsheet files (`ImportProductModal`).
   - Safe deletion protection preventing removal of units or categories referenced by existing products.

6. **Warehouse Stock (`/inventory`)**
   - **Stock & Reorder Point:** Live balance across variants with reorder point badges and low-stock indicators.
   - **Purchase Orders (`PurchaseOrderTab`):** Create, manage, and receive Purchase Orders directly into Goods Receipts.
   - **Goods Receipt (GRN):** Record incoming purchase shipments from suppliers, update costs, and receive stock.
   - **Stock Take (Opname):** Physical stock count verification against system balance with discrepancy tracking and notes.
   - **Suppliers:** Manage vendor list and contact information.

7. **Member Management (`/member`)**
   - **Member Directory:** View, search, and filter members by type, department, and status.
   - **Member Registration & Editing:** Add new members with card codes, assign tiers and departments, update member information.
   - **Digital Member Card:** Generate QR-coded member cards with canvas-based PNG export (`MemberCardModal`).
   - **Member Wallet & Credit:** Top-up member wallet balances, inspect wallet/credit transaction ledgers, and record credit payments (`MemberWalletModal`, `MemberCreditModal`).
   - **Billing & Payroll Deductions:** Generate monthly member bills and manage payroll deduction batches (`MemberBillingTab`).
   - **Member Types & Departments:** Configure member tiers (discount rates, credit limits) and corporate departments.
   - **Status Toggle:** Quickly activate or deactivate member accounts.

8. **Reporting & Analytics (`/report`)**
   - **Transaction History Tab:** Server-side paginated sales history with sortable columns, date range filters, search, and CSV export.
   - **Shift History Tab:** View cashier shift logs with opening/closing balances, variances, and performance metrics.
   - **Cash Movements Tab:** Detailed cash-in/cash-out records with reasons, categories, and summary totals.
   - **Void & Return Modals:** View void/return transaction details directly from report table, with manager PIN verification for voiding or returning sales.
   - **Advanced Reports:** Inspect advanced sales analytics (`SalesAdvancedReports`) and member finance reports (`MemberFinanceReports`).
   - **Receipt Reprint:** Reprint past transaction receipts with thermal printer formatting (58mm/80mm paper size optimized).

9. **Cafe Management (`/cafe`)**
   - **Modifiers:** Configure add-on modifier groups, options, and pricing (`CafeModifierPage`).
   - **Recipes (`CafeRecipeTab`):** Define product and modifier ingredient recipes for automatic stock deduction and restocking.

10. **Settings (`/settings`)** *(Permission-guarded)*
   - **Outlets & Modules:** Manage outlet profiles and toggle enabled modules per outlet.
   - **Users & Roles:** Create, update, and deactivate staff accounts, assign Spatie roles, and configure manager/cash drawer PINs.
   - **Taxes & Payment Methods:** Configure tax rates and active payment methods.
   - **Sales Targets:** Set monthly sales targets for the overview dashboard.
   - **Audit Logs:** Inspect system activity and security audit logs.

---

## API Endpoints

All endpoints are prefixed with `/api/v1`. Protected endpoints require `Authorization: Bearer <token>`.

### Authentication
| Method | Endpoint | Description |
|---|---|---|
| `POST` | `/auth/login` | Login with email & password; returns user, token, roles, and permissions |
| `POST` | `/auth/logout` | Revoke current access token |

### Sales & Point of Sale
| Method | Endpoint | Description |
|---|---|---|
| `POST` | `/sales` | Process and store a completed sale transaction |
| `POST` | `/sales/{id}/void` | Void an existing sale transaction |
| `POST` | `/sales/{id}/returns` | Process a partial or full sale return with restock option |
| `GET` | `/sales/hold` | List all parked/held bills for the outlet |
| `PUT` | `/sales/{id}/hold` | Update an existing parked bill |
| `POST` | `/sales/{id}/cancel-hold` | Cancel and delete a parked bill |
| `POST` | `/sales/{id}/pay` | Complete payment on a held bill |
| `GET` | `/pos/catalog` | Fetch active products, variants, units, and categories for POS |
| `GET` | `/payment-methods` | List active payment methods |

### Cash & Shifts
| Method | Endpoint | Description |
|---|---|---|
| `GET` | `/shifts/current` | Retrieve the active shift for current cashier/outlet |
| `POST` | `/shifts/open` | Open a new cashier shift with opening cash float |
| `POST` | `/shifts/{id}/movements` | Record a cash-in or cash-out drawer movement |
| `POST` | `/shifts/{id}/close` | Close shift, input physical count, and compute variance |

### Inventory & Stock
| Method | Endpoint | Description |
|---|---|---|
| `GET` | `/suppliers` | List all registered suppliers |
| `POST` | `/suppliers` | Create a new supplier |
| `GET` | `/inventory/stocks` | List current variant stock levels and reorder points |
| `PUT` | `/inventory/stocks/reorder-point` | Update the reorder threshold for a product variant |
| `GET` | `/inventory/goods-receipts` | List goods receipts (GRN) history |
| `POST` | `/inventory/goods-receipts` | Create a Goods Receipt Note, update moving average cost, and log ledger |
| `GET` | `/inventory/stock-opnames` | List stock opname records |
| `POST` | `/inventory/stock-opnames` | Record physical stock audit and adjust stock balance |

### Product Master (Catalog CRUD)
| Method | Endpoint | Description |
|---|---|---|
| `GET` | `/catalog/categories` | List product categories |
| `POST` | `/catalog/categories` | Create a product category |
| `PUT` | `/catalog/categories/{id}` | Update a product category |
| `DELETE` | `/catalog/categories/{id}` | Delete a category (safely guarded against active products) |
| `GET` | `/catalog/units` | List units of measure |
| `POST` | `/catalog/units` | Create a unit of measure |
| `DELETE` | `/catalog/units/{id}` | Delete a unit (guarded against active variants) |
| `GET` | `/catalog/products` | List all products with variants, units, and barcodes |
| `POST` | `/catalog/products` | Create a product with nested variants and barcodes |
| `PUT` | `/catalog/products/{id}` | Update product and synchronize nested variants |
| `DELETE` | `/catalog/products/{id}` | Soft-delete a product and its variants |
| `POST` | `/catalog/products/import` | Bulk import products and initial stock from spreadsheet |

### Members
| Method | Endpoint | Description |
|---|---|---|
| `GET` | `/member/departments` | List member corporate departments |
| `POST` | `/member/departments` | Create a new department |
| `PUT` | `/member/departments/{id}` | Update a department |
| `DELETE` | `/member/departments/{id}` | Delete a department |
| `GET` | `/member/types` | List member types (discounts, credit limits) |
| `POST` | `/member/types` | Create a member type |
| `PUT` | `/member/types/{id}` | Update a member type |
| `DELETE` | `/member/types/{id}` | Delete a member type |
| `GET` | `/members/lookup` | Quick member lookup by card code, phone, or member number |
| `GET` | `/members` | List member directory with filter by type, department, and status |
| `POST` | `/members` | Register a new member |
| `PUT` | `/members/{id}` | Update member information |
| `DELETE` | `/members/{id}` | Delete a member |
| `PATCH` | `/members/{id}/toggle-status` | Toggle member active/inactive status |
| `GET` | `/members/{id}/wallet-transactions` | List member wallet transaction ledger |
| `GET` | `/members/{id}/credit-transactions` | List member credit (kasbon) transaction ledger |
| `POST` | `/members/{id}/credit-payments` | Record a member credit payment |
| `GET` | `/member/bills` | List generated member bills |
| `POST` | `/member/bills/generate` | Generate monthly member bills |
| `GET` | `/member/payroll-deductions` | List payroll deduction batches |
| `POST` | `/member/payroll-deductions` | Create a payroll deduction batch |
| `GET` | `/member/payroll-deductions/{id}` | View payroll deduction batch details |
| `POST` | `/member/payroll-deductions/{id}/export` | Mark payroll deduction batch as exported |
| `POST` | `/member/payroll-deductions/{id}/pay` | Mark payroll deduction batch as paid |
| `DELETE` | `/member/payroll-deductions/{id}` | Delete a payroll deduction batch |

### Reporting
| Method | Endpoint | Description |
|---|---|---|
| `GET` | `/reports/sales/summary` | Overall sales summary (turnover, discounts, taxes, returns, COGS, gross profit) |
| `GET` | `/reports/sales/by-product` | Sales report aggregated by product / variant |
| `GET` | `/reports/sales/by-payment-method` | Revenue breakdown across payment methods |
| `GET` | `/reports/sales/by-cashier` | Sales performance breakdown per cashier |
| `PUT` | `/reports/overview/target` | Update monthly sales target for the overview dashboard |
| `GET` | `/sales` | Transaction history with server-side pagination, sorting, and CSV export |
| `GET` | `/shifts` | Shift history with filter by date range, cashier, and status |
| `GET` | `/cash-movements` | Cash movement logs (cash-in/cash-out) with filter, summary, and category grouping |

### Core & Settings
| Method | Endpoint | Description |
|---|---|---|
| `GET` | `/core/notifications` | Fetch recent activity notifications (low stock, receipts, opnames, cash movements, catalog imports) |
| `GET` | `/core/outlets` | List outlets |
| `PUT` | `/core/outlets/{id}` | Update outlet details |
| `GET` | `/core/outlets/{outletId}/modules` | List enabled/disabled modules for an outlet |
| `PUT` | `/core/outlets/{outletId}/modules` | Toggle or update outlet modules |
| `GET` | `/core/roles` | List available RBAC roles |
| `GET` | `/core/users` | List users |
| `POST` | `/core/users` | Create a new user |
| `PUT` | `/core/users/{id}` | Update user details, role, or PIN |
| `DELETE` | `/core/users/{id}` | Delete a user |
| `GET` | `/core/taxes` | List tax configurations |
| `POST` | `/core/taxes` | Create a tax configuration |
| `PUT` | `/core/taxes/{id}` | Update a tax configuration |
| `DELETE` | `/core/taxes/{id}` | Delete a tax configuration |
| `GET` | `/core/payment-methods` | List payment methods |
| `POST` | `/core/payment-methods` | Create a payment method |
| `PUT` | `/core/payment-methods/{id}` | Update a payment method |
| `GET` | `/core/audit-logs` | List system audit logs |

---

## Database Schema

> **Convention:** All monetary amounts are stored as integer `BIGINT` (Rupiah). Quantities are stored as `DECIMAL(14,3)`.

### Core

#### `tenants`
| Column | Type | Description |
|---|---|---|
| `id` | bigint PK | Auto increment |
| `name` | string | Tenant business name |
| `code` | string UNIQUE | Unique tenant slug/code |
| `domain` | string UNIQUE nullable | Custom domain |
| `is_active` | boolean | Active status |
| `settings` | jsonb nullable | Global tenant configuration |

#### `users`
| Column | Type | Description |
|---|---|---|
| `id` | bigint PK | |
| `tenant_id` | FK → `tenants` nullable | |
| `name` | string | Full name |
| `email` | string UNIQUE | Login email |
| `password` | string | Hashed password |
| `pin_hash` | string nullable | Hashed 6-digit cashier PIN |
| `is_active` | boolean | |
| `last_login_at` | timestampTz nullable | |

#### `outlets`
| Column | Type | Description |
|---|---|---|
| `id` | bigint PK | |
| `tenant_id` | FK → `tenants` | |
| `code` | string(50) | Unique per tenant |
| `name` | string | Branch / outlet name |
| `address` | text nullable | Physical address |
| `phone` | string(30) nullable | Contact phone number |
| `npwp` | string(50) nullable | Tax ID |
| `timezone` | string(50) | Default: `Asia/Jakarta` |
| `receipt_header` | text nullable | Header message on receipts |
| `receipt_footer` | text nullable | Footer message on receipts |
| `is_active` | boolean | |

#### `user_outlets` *(pivot)*
| Column | Type | Description |
|---|---|---|
| `user_id` | FK → `users` | Composite PK |
| `outlet_id` | FK → `outlets` | Composite PK |
| `is_default` | boolean | Default outlet for cashier |

#### `payment_methods`
| Column | Type | Description |
|---|---|---|
| `id` | bigint PK | |
| `tenant_id` | FK → `tenants` | |
| `code` | string(50) | `cash`, `edc`, `qris`, `member_wallet`, etc. |
| `name` | string(100) | Display name |
| `type` | string(30) | `cash`, `edc`, `qris`, `transfer` |
| `sort_order` | integer | UI sorting order |
| `is_active` | boolean | |

#### `taxes`
| Column | Type | Description |
|---|---|---|
| `id` | bigint PK | |
| `tenant_id` | FK → `tenants` | |
| `name` | string(100) | Tax name (e.g. PPN 11%) |
| `rate_percent` | decimal(5,2) | Rate percentage |
| `is_inclusive` | boolean | Whether price includes tax |
| `is_active` | boolean | |

---

### Catalog

#### `categories`
| Column | Type | Description |
|---|---|---|
| `id` | bigint PK | |
| `tenant_id` | FK → `tenants` | |
| `parent_id` | FK → `categories` nullable | Nested hierarchy |
| `name` | string | Category name |
| `sort_order` | integer | |
| `is_active` | boolean | |

#### `units`
| Column | Type | Description |
|---|---|---|
| `id` | bigint PK | |
| `tenant_id` | FK → `tenants` | |
| `code` | string(30) | `pcs`, `box`, `kg`, `cup` |
| `name` | string(100) | Full unit name |

#### `products`
| Column | Type | Description |
|---|---|---|
| `id` | bigint PK | |
| `tenant_id` | FK → `tenants` | |
| `category_id` | FK → `categories` nullable | |
| `name` | string | Product name |
| `kind` | string(30) | `goods`, `service`, `menu`, `ingredient` |
| `image_path` | string nullable | |
| `track_stock` | boolean | Enable stock inventory tracking |
| `tax_id` | FK → `taxes` nullable | |
| `description` | text nullable | |
| `is_active` | boolean | |

#### `product_variants`
| Column | Type | Description |
|---|---|---|
| `id` | bigint PK | |
| `tenant_id` | FK → `tenants` | |
| `product_id` | FK → `products` | |
| `sku` | string(100) | UNIQUE per tenant |
| `name` | string | Variant name (e.g. "500ml", "Size L") |
| `base_unit_id` | FK → `units` | Primary unit of measure |
| `cost_price` | bigint | Moving average cost (COGS/HPP) |
| `sell_price` | bigint | Default retail selling price |
| `is_active` | boolean | |

#### `variant_barcodes`
| Column | Type | Description |
|---|---|---|
| `id` | bigint PK | |
| `tenant_id` | FK → `tenants` | |
| `variant_id` | FK → `product_variants` | |
| `unit_id` | FK → `units` nullable | |
| `barcode` | string(100) | UNIQUE per tenant |

---

### Sales

#### `sales`
| Column | Type | Description |
|---|---|---|
| `id` | bigint PK | |
| `uuid` | uuid UNIQUE | Client-generated idempotency UUID |
| `tenant_id` | FK → `tenants` | |
| `outlet_id` | FK → `outlets` | |
| `shift_id` | FK → `shifts` nullable | Associated active cashier shift |
| `receipt_no` | string(100) | UNIQUE per outlet (e.g. `INV-20261128-00001`) |
| `cashier_id` | FK → `users` | |
| `member_id` | FK → `members` nullable | |
| `order_type` | string(30) | `dine_in`, `take_away`, `delivery` |
| `table_id` | bigint nullable | Optional table reference |
| `status` | string(30) | `hold`, `completed`, `voided` |
| `subtotal` | bigint | Line items subtotal |
| `discount_total` | bigint | Total discount applied |
| `tax_total` | bigint | Total tax applied |
| `service_total` | bigint | Total service fee |
| `rounding` | bigint | Cash payment rounding amount |
| `grand_total` | bigint | Final payable total |
| `paid_total` | bigint | Amount paid by customer |
| `change_total` | bigint | Change returned to customer |
| `note` | text nullable | Transaction notes or Hold Bill reason |
| `sold_at` | timestampTz | Transaction timestamp |
| `voided_at` | timestampTz nullable | Timestamp when voided |
| `void_reason` | text nullable | Reason for void |
| `voided_by` | FK → `users` nullable | User who authorized the void |

#### `sale_items`
| Column | Type | Description |
|---|---|---|
| `id` | bigint PK | |
| `sale_id` | FK → `sales` | |
| `variant_id` | FK → `product_variants` | |
| `unit_id` | FK → `units` | |
| `name_snapshot` | string | Product name snapshot at checkout |
| `sku_snapshot` | string(100) | SKU snapshot at checkout |
| `qty` | decimal(14,3) | Purchased quantity |
| `unit_price` | bigint | Unit price snapshot at checkout |
| `cost_snapshot` | bigint | COGS (HPP) snapshot for accurate profit calculation |
| `discount_amount` | bigint | Line item discount |
| `tax_amount` | bigint | Line item tax |
| `line_total` | bigint | Net item total |
| `modifiers` | jsonb nullable | Modifiers, notes, or customizations |

#### `sale_payments`
| Column | Type | Description |
|---|---|---|
| `id` | bigint PK | |
| `sale_id` | FK → `sales` | |
| `payment_method_id` | FK → `payment_methods` | |
| `amount` | bigint | Tendered amount |
| `reference` | string(100) nullable | Card auth code / EDC / QRIS trace number |
| `status` | string(30) | `paid`, `pending`, `failed`, `void` |
| `paid_at` | timestampTz | |

#### `sale_returns` & `sale_return_items`
| Column | Type | Description |
|---|---|---|
| `id` | bigint PK | |
| `sale_id` | FK → `sales` | Original sales transaction |
| `return_no` | string(50) UNIQUE | Auto-generated return receipt number |
| `reason` | string(255) | Return justification |
| `refund_method_id` | FK → `payment_methods` | Refund payment method |
| `refund_total` | bigint | Total refunded amount |
| `approved_by` | FK → `users` nullable | Manager approval |
| `user_id` | FK → `users` | Cashier processing the return |

---

### Cash & Shifts

#### `registers`
| Column | Type | Description |
|---|---|---|
| `id` | bigint PK | |
| `tenant_id` | FK → `tenants` | |
| `outlet_id` | FK → `outlets` | |
| `name` | string(100) | Register name (e.g. "Cashier 1 - Front POS") |
| `code` | string(50) | UNIQUE per outlet |
| `is_active` | boolean | |

#### `shifts`
| Column | Type | Description |
|---|---|---|
| `id` | bigint PK | |
| `uuid` | uuid UNIQUE | Client-generated shift UUID |
| `tenant_id` | FK → `tenants` | |
| `outlet_id` | FK → `outlets` | |
| `register_id` | FK → `registers` | |
| `user_id` | FK → `users` | Cashier who opened the shift |
| `opened_at` | timestampTz | |
| `closed_at` | timestampTz nullable | |
| `opening_cash` | bigint | Initial drawer float |
| `expected_cash` | bigint | System-calculated expected drawer balance |
| `counted_cash` | bigint nullable | Actual physical cash count entered at shift close |
| `diff_cash` | bigint | Variance (`counted_cash - expected_cash`) |
| `total_cash_sales` | bigint | Cash sales collected during shift |
| `total_non_cash_sales` | bigint | Non-cash sales processed during shift |
| `total_cash_in` | bigint | Extra cash deposits during shift |
| `total_cash_out` | bigint | Petty cash withdrawals during shift |
| `status` | string(30) | `open`, `closed`, `reconciled` |
| `note` | text nullable | |

#### `cash_movements`
| Column | Type | Description |
|---|---|---|
| `id` | bigint PK | |
| `shift_id` | FK → `shifts` | |
| `type` | string(30) | `sale_cash`, `cash_in`, `cash_out` |
| `amount` | bigint | Movement amount |
| `category` | string(50) nullable | Expense category |
| `reason` | text | Movement purpose or receipt reference |
| `sale_id` | FK → `sales` nullable | Linked transaction if applicable |
| `user_id` | FK → `users` | Cashier |

---

### Inventory & Stock Ledger

#### `suppliers`
| Column | Type | Description |
|---|---|---|
| `id` | bigint PK | |
| `tenant_id` | FK → `tenants` | |
| `code` | string(50) | UNIQUE per tenant |
| `name` | string(100) | Supplier name |
| `phone` | string(30) nullable | Contact phone number |
| `address` | text nullable | Address |
| `is_active` | boolean | |

#### `goods_receipts` & `goods_receipt_items`
Header and line-item tables for Goods Receipt Notes (GRN).
- Generates atomic document numbers (`GRN-YYYYMMDD-XXXXX`).
- Line items convert received units to base units using `conversion_factor`.
- Recalculates product Moving Average Cost (HPP) in real-time.
- Automatically inserts positive entries into `stock_movements`.

#### `stock_levels`
| Column | Type | Description |
|---|---|---|
| `outlet_id` | FK → `outlets` | Composite PK |
| `variant_id` | FK → `product_variants` | Composite PK |
| `qty` | decimal(14,3) | Current stock balance in base unit |
| `reorder_point` | decimal(14,3) | Low-stock alert threshold |

#### `stock_movements` *(Append-only Ledger)*
| Column | Type | Description |
|---|---|---|
| `id` | bigint PK | |
| `outlet_id` | FK → `outlets` | |
| `variant_id` | FK → `product_variants` | |
| `type` | string(30) | `receipt`, `sale`, `opname`, `return`, `adjustment` |
| `qty_change` | decimal(14,3) | Positive (in) or negative (out) |
| `qty_after` | decimal(14,3) | Balance snapshot after the movement |
| `unit_cost` | bigint | Cost of goods (COGS) at time of movement |
| `ref_type` | string(50) nullable | Reference entity (e.g. `goods_receipts`, `sales`, `stock_opnames`) |
| `ref_id` | bigint nullable | Reference entity ID |
| `note` | text nullable | Audit note |
| `user_id` | FK → `users` | |
| `created_at` | timestampTz | Movement timestamp |

#### `stock_opnames` & `stock_opname_items`
Physical stock take audit tables:
- Records `system_qty`, `physical_qty`, `diff_qty`, and `unit_cost`.
- Writes balancing adjustment entries to `stock_movements` to reconcile actual counts.

---

### Member

#### `departments`
| Column | Type | Description |
|---|---|---|
| `id` | bigint PK | |
| `tenant_id` | FK → `tenants` | |
| `code` | string(30) | Corporate or institutional department code |
| `name` | string(100) | Department name |
| `is_active` | boolean | |

#### `member_types`
| Column | Type | Description |
|---|---|---|
| `id` | bigint PK | |
| `tenant_id` | FK → `tenants` | |
| `name` | string(100) | Tier name (e.g. Regular, Employee, VIP) |
| `discount_percent` | decimal(5,2) | Automatic percentage discount on sales |
| `default_credit_limit` | bigint | Default ceiling for credit/payroll deductions |
| `points_rate` | decimal(5,2) | Loyalty points accumulation rate |
| `is_active` | boolean | |

#### `members`
| Column | Type | Description |
|---|---|---|
| `id` | bigint PK | |
| `tenant_id` | FK → `tenants` | |
| `member_no` | string(50) | UNIQUE per tenant |
| `member_type_id` | FK → `member_types` | Associated membership tier |
| `department_id` | FK → `departments` nullable | Associated company/department |
| `name` | string(150) | Member full name |
| `card_code` | string(100) | Barcode / NFC / QR card code |
| `phone` | string(30) nullable | Contact phone number |
| `email` | string(100) nullable | Email address |
| `credit_limit` | bigint | Approved credit ceiling |
| `status` | string(20) | `active`, `inactive`, `blocked` |

#### `member_wallets`
| Column | Type | Description |
|---|---|---|
| `member_id` | FK → `members` PK | One-to-one relationship |
| `balance` | bigint | Prepaid wallet balance (enforces `balance >= 0`) |
| `credit_used` | bigint | Outstanding credit / payroll deduction total |

---

## Entity Relationship Diagram (ERD)

```
tenants
  ├── outlets (tenant_id)
  │     ├── user_outlets (outlet_id) ←─ users (user_id)
  │     ├── outlet_modules (outlet_id)
  │     ├── registers (outlet_id)
  │     │     └── shifts (register_id)
  │     │           └── cash_movements (shift_id)
  │     ├── sales (outlet_id)
  │     │     ├── sale_items (sale_id)
  │     │     ├── sale_payments (sale_id)
  │     │     └── sale_returns (sale_id)
  │     │           └── sale_return_items (return_id)
  │     ├── receipt_counters (outlet_id)
  │     ├── return_counters (outlet_id)
  │     ├── goods_receipts (outlet_id)
  │     │     └── goods_receipt_items (goods_receipt_id)
  │     ├── goods_receipt_counters (outlet_id)
  │     ├── stock_levels (outlet_id)
  │     ├── stock_movements (outlet_id)
  │     ├── stock_opnames (outlet_id)
  │     │     └── stock_opname_items (stock_opname_id)
  │     └── stock_opname_counters (outlet_id)
  ├── users (tenant_id)
  ├── taxes (tenant_id)
  ├── payment_methods (tenant_id)
  ├── categories (tenant_id, parent_id → self)
  ├── units (tenant_id)
  ├── products (tenant_id)
  │     └── product_variants (product_id)
  │           ├── variant_units (variant_id)
  │           └── variant_barcodes (variant_id)
  ├── suppliers (tenant_id)
  ├── departments (tenant_id)
  ├── member_types (tenant_id)
  └── members (tenant_id)
        └── member_wallets (member_id)
```

---

## License

This is a private project. All rights reserved.

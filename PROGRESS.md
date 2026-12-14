# Project Execution Progress Tracker: POS & Billing System

**Current Phase:** Phase 4 Complete — Ready for Phase 5 (Free-Tier Cloud Deployment)  
**Last Updated:** 2026-12-14  

---

## 1. High-Level Status Dashboard
- **Backend Architecture:** Node.js + Express REST API directly wired to **PostgreSQL** via native `pg` connection pool (No Prisma, per CR-007).
- **Backend Port:** `http://localhost:5000` (live and healthy).
- **Frontend Port:** `http://localhost:3000` (Vite dev server with `/api` proxy to Port 5000).
- **WhatsApp Gateway:** `http://localhost:2785` (API) & `http://localhost:2886` (QR pairing UI).
- **Database Status:** PostgreSQL database `pos_billing_db` initialized with 14 relational tables, auto-seeding, and ACID transactions.
- **Frontend Build:** `npm run build` completed with zero errors.

---

## 2. Completed Backend Modules (PostgreSQL Driven)

| Module | Route Endpoint | Database Backed Operations | Status |
| :--- | :--- | :--- | :---: |
| **Health Check** | `GET /api/health` | Uptime, PostgreSQL status check | ✅ Live |
| **Stores & Slabs** | `GET /api/stores`, `GET /api/stores/profile`, `PUT /api/stores/:id` | `stores` profile query & update | ✅ Live |
| **Categories** | `GET /api/categories`, `POST /api/categories` | `categories` query & insert | ✅ Live |
| **Tax Rates** | `GET /api/tax-rates`, `POST /api/tax-rates` | `tax_rates` slabs (0%, 5%, 12%, 18%, 28%) | ✅ Live |
| **Products** | `GET /api/products`, `GET /api/products/:id`, `GET /api/products/barcode/:barcode`, `POST /api/products`, `PUT /api/products/:id`, `DELETE /api/products/:id` | `products` table query, barcode lookup, cost, tax, stock, soft-delete | ✅ Live |
| **Customers** | `GET /api/customers`, `GET /api/customers/by-mobile/:mobile`, `POST /api/customers`, `PUT /api/customers/:id`, `DELETE /api/customers/:id` | `customers` table with 10-digit mobile lookup & visit counters | ✅ Live |
| **Vendors** | `GET /api/vendors`, `POST /api/vendors`, `PUT /api/vendors/:id`, `DELETE /api/vendors/:id` | `vendors` directory with `vendor_code` generation | ✅ Live |
| **Purchase Orders** | `GET /api/purchase-orders`, `POST /api/purchase-orders`, `PUT /api/purchase-orders/:id/status` | `purchase_orders` header & items with PO number sequencing | ✅ Live |
| **Material Inward** | `GET /api/material-inward`, `POST /api/material-inward` | Transactional inward docket, thermal barcode generation, product stock increment | ✅ Live |
| **Material Returns** | `GET /api/material-returns`, `POST /api/material-returns`, `GET /api/material-returns/reasons` | Vendor return notes linked to `return_reasons`, product stock decrement | ✅ Live |
| **Held Buckets** | `GET /api/buckets`, `POST /api/buckets`, `DELETE /api/buckets/:id` | `staged_buckets` staging cart storage | ✅ Live |
| **Invoicing & Checkout**| `GET /api/invoices`, `GET /api/invoices/:id`, `POST /api/invoices`, `POST /api/invoices/:id/cancel` | Transactional checkout with sequential `INV-2627-XXXXXX` numbering, GST line splits, product stock decrement, customer spend update, and soft-cancellation reversing stock | ✅ Live |
| **Reports & Analytics** | `GET /api/reports/dashboard`, `GET /api/reports/daily-sales`, `GET /api/reports/vendor-wise-sale`, `GET /api/reports/vendor-wise-expired-stock` | Real-time SQL aggregations on `invoices` & `products` | ✅ Live |
| **Users & Roles** | `GET /api/users`, `POST /api/users`, `PUT /api/users/:id/role`, `DELETE /api/users/:id`, `GET /api/users/permissions-matrix` | `users` accounts & RBAC `permissions_matrix` | ✅ Live |
| **Settings** | `GET /api/settings`, `GET /api/settings/store-profile`, `PUT /api/settings/store-profile` | Store profile & tax slabs bundle | ✅ Live |
| **WhatsApp Service** | `GET /api/whatsapp/status`, `POST /api/whatsapp/send` | Proxies to OpenWA on port 2785 with simulated fallback | ✅ Live |

---

## 3. Verified End-to-End Test Results
- **Real-Time Bucket Inventory Deduction & Hold Reservation Gate:** ✅ **PASSED (100% Functional & Live)**
  - **Immediate Inventory Reservation:** When items are added or incremented in the cart (via click, barcode/QR scan, or stepper `+`), stock is immediately deducted from PostgreSQL `products.stock_quantity` via `POST /api/buckets/reserve` with row-level transaction safety. Serialized label units are atomically marked `Reserved`.
  - **Hold Bucket Persistence (F8):** When a bucket is held, items remain deducted in the PostgreSQL inventory so any subsequent billing session sees the reduced stock quantity.
  - **Resume vs Discard Logic:** 
    - Resuming a held bucket loads items into the active cart and deletes the staged record with `revertStock: false` (stock stays reserved in cart).
    - Discarding a held bucket or clearing all held buckets restores item quantities back to `products.stock_quantity` in PostgreSQL and resets label units to `InStock`.
  - **Line Item Deletion & Cart Clear (Alt + C):** Removing an item row or decrementing with `-` or clearing the active cart automatically calls `POST /api/buckets/release` / `POST /api/buckets/release-all` to revert inventory stock back to the shelf.
  - **Pre-Deducted Checkout Guard:** `CreateInvoiceAsync` in `PosDbService.cs` checks `cart.isStockPreDeducted`. It skips the second deduction and skips zero-stock verification blocks, ensuring sales are recorded, stock movements logged, and serialized units marked `Sold` without double deduction.
  - **Automated & Browser Verification:** 38/38 tests passing in `Backend.Tests` including integration tests `BucketItem_Reserve_And_Release_Adjusts_Product_Stock`, `Bucket_Hold_And_Discard_Restores_Stock_Correctly`, and `PreDeducted_Checkout_Does_Not_Double_Deduct_Stock`. End-to-end browser subagent verified product card stock drop from 10 to 9 on add, preservation across hold, and restoration back to 10 on remove.
- **POS Generate Invoice Flow Resolution:** ✅ **PASSED (100% Functional & Live)**
  - **Missing Import Fixed:** Imported `InvoiceSuccessDialog` in `PosTerminal.jsx` preventing `ReferenceError: InvoiceSuccessDialog is not defined` crash.
  - **Payload Normalization:** Hardened `InvoiceSuccessDialog.jsx`, `printService.js`, and `whatsappService.js` to seamlessly extract properties from camelCase JSON from ASP.NET Core API as well as PascalCase DTOs with safe fallbacks.
  - **Cash Tender Defaulting:** Auto-defaults tendered cash to cart grand total when unentered in Cash mode so checkout completes with a single click.
  - **End-to-End Browser Verification:** Successfully generated invoice `INV-2627-000162`, verified item breakdown, store headers, and 'New Bill' reset in live browser.
- **Sales Invoices Module Verification Gate:** ✅ **PASSED (100% Functional & Live)**
  - **Backend REST API:** `GET /api/invoices`, `GET /api/invoices/stats`, `GET /api/invoices/:id`, `POST /api/invoices`, `POST /api/invoices/:id/cancel` fully responsive and connected to PostgreSQL `pos_billing_db`.
  - **Database Integration:** Real-time query filtering by date range, search query, payment mode, and active/cancelled status.
  - **Stock Reversal & Soft-Cancellation:** Verified cancellation of `INV-2627-000120` automatically restored product `prd_03` inventory stock from 13.000 to 14.000 in PostgreSQL with ACID transactional integrity.
  - **Frontend UI & Routing:** Fixed missing `TableContainer` import in `InvoiceDetail.jsx`. All views (`/apps/invoice` and `/apps/invoice/:id`) render without error.
  - **Compliance & Printing:** 5 KPI summary cards, GST tax slab analysis, amount in words, thermal 80mm slip, A4 Tax Invoice formatting, and CSV export thoroughly verified in live browser.
- **Executive Dashboard Module Verification Gate:** ✅ **PASSED (100% Functional & Live)**
  - **Backend REST API & Aggregations:** Enriched `GET /api/reports/dashboard` & `GET /api/reports/kpis` with live PostgreSQL database metrics (`totalSales`, `cashSales`, `upiSales`, `totalTax`, `invoiceCount`, `lowStockCount`, `expiringCount`). Exposed `GET /api/reports/vendor-wise-sale` and `GET /api/reports/vendor-wise-expired-stock`.
  - **Frontend Telemetry UI:** Modernized `Dashboard.jsx` with real-time revenue telemetry, counter payment split visual progress bar (Cash vs UPI), and AOV metrics.
  - **Interactive Cross-Module Navigation:** Added direct row-click navigation from Recent Sales Invoices directly into `/apps/invoice/:id`, fast link to `/apps/invoice`, FEFO batch alert navigation directly to `/apps/product`, and top "Launch POS Terminal" quick-action to `/apps/bucket`.
- **POS Terminal Module Verification Gate:** ✅ **PASSED (100% Functional & Live)**
  - **PostgreSQL Cart Persistence (`staged_buckets`):** Replaced in-memory cart storage with durable database persistence in `PosDbService.cs` (`GetBucketsAsync`, `SaveBucketAsync`, `DeleteBucketAsync`) and `BucketsController.cs`.
  - **Frontend Redux & API Integration:** Added `bucketService.js` and wired Hold (F8), Resume, and Discard actions in `PosTerminal.jsx` with real-time UI state sync.
  - **Live Workflow Validation:** Verified product search, category filtering, cart addition, barcode scanning simulation, cart hold to `BKT-01`, cart resume, customer assignment ("Priya Patel"), exact cash tender checkout, sequential invoice creation (`INV-2627-000121`), receipt preview, and real-time inventory decrement (Cow Milk 500ml stock decremented from 388 to 386 in PostgreSQL).
  - **Production Build:** Vite production build passed with 11,726 modules transformed and 0 errors.

- **Product Catalog Module Verification Gate:** ✅ **PASSED (100% Functional & Live)**
  - **Backend REST API & PostgreSQL Integrity:** Added `GET /api/products/stats` endpoint delivering real-time telemetry (Active SKUs, Low Stock warnings, Perishable FEFO counts, Total units, Total valuation). Enhanced `CreateProductAsync` and `UpdateProductAsync` to properly support 0% GST exempt products, shelf-life days modification, barcode assignments, and category joins returning clean `CategoryName`.
  - **KPI Metrics Telemetry:** Modernized `ProductList.jsx` with 4 top KPI telemetry cards directly powered by PostgreSQL database aggregations.
  - **Dynamic Multi-Category & Search Filtering:** Implemented category chip tabs (`All Items`, `Dairy`, `Bakery`, `Beverages`, `Staples`, `Snacks`) with active styling and real-time multi-field search (Name, Barcode, Ingredients) with clear button.
  - **Add & Edit Product Flow:** Created smooth slide-out drawer handling both creation and editing with full Formik + Yup validation, unit-of-measure configuration (`PCS`, `KG`, `GM`, `LTR`, `ML`, `PACK`, `BOX`), tax slab selector, shelf-life expiry switch, and custom/auto barcode generation.
  - **Scannable Thermal Barcode / QR Label Modal:** Integrated 80mm retail label preview dialog with scannable QR code (`qrcode.react`), barcode text, MRP (incl. GST), packed date, best before date, and clean print action.
  - **MUI Confirmation Dialog Soft Delete:** Implemented custom confirmation modal (`Deactivate Product`) replacing native alerts, ensuring clean archiving (`record_status = 1`) and live removal from active queries.
  - **Catalog Export:** Added CSV export generating complete audit-ready inventory data file with BOM encoding.
  - **Production Build:** Vite production build passed with 11,726 modules transformed and 0 errors.

- **Material Inward Module Verification Gate:** ✅ **PASSED (100% Functional & Live)**
  - **ACID Stock Increment & PO Synchronization:** Inward receipts (`POST /api/material-inward`) run within atomic database transactions incrementing product inventory stock in `products` (e.g., Cow Milk 500ml stock incremented by 50.000 from 423 to 473) and automatically transitioning reconciled Purchase Orders to `'Received'`.
  - **Backend API Endpoints:** Added `GET /api/material-inward/stats` computing live telemetry (`TotalInwards`, `TodayInwards`, `ActiveVendors`, `PoInwards`), `GET /api/material-inward/{id}` for single docket inspection, and enriched `GetMaterialInwardAsync` with vendor name lookups and full items json.
  - **Inward History Dockets Registry:** Upgraded `MaterialInward.jsx` with a comprehensive 2-tab interface featuring an Inward Dockets History table with multi-field search (Docket ID, PO, Vendor), item counts, total consignment valuation, and docket inspection dialog.
  - **PO vs Direct Inward Stepper Wizard:** 3-step workflow supporting receipt against approved Purchase Orders with automatic item preloading, as well as Direct Consignment Inward with dynamic product picking from catalog.
  - **Batch Expiry & Thermal Barcode Generation:** Reconciles received quantities against ordered quantities, computes batch expiry from shelf-life rules, generates scannable QR stickers (`QRCodeSVG`), and triggers isolated thermal label printing.
  - **Register Export:** Added CSV export generating complete material inward register with UTF-8 BOM.
  - **Production Build:** Vite production build passed with 11,726 modules transformed and 0 errors.

- **Purchase Orders Module Verification Gate:** ✅ **PASSED (100% Functional & Live)**
  - **Backend REST API & PostgreSQL Integrity:** Built full suite in `PurchaseOrdersController.cs` and `PosDbService.cs`:
    - `GET /api/purchase-orders`: Multi-criteria querying with status, vendorId, and search filtering.
    - `GET /api/purchase-orders/stats`: Live PostgreSQL telemetry computing TotalOrders, PendingOrders, ReceivedOrders, and TotalSpend.
    - `GET /api/purchase-orders/{id}`: Single PO retrieval by UUID or document number.
    - `POST /api/purchase-orders`: Atomic order issuance with sequential `PO-2026-XXXXX` numbering, JSON items parsing, and vendor linkage.
    - `PUT /api/purchase-orders/{id}/status`: Strong model `StatusUpdateRequest` transitioning order status (`Sent`, `Partially Received`, `Received`, `Cancelled`).
  - **KPI Metrics Telemetry:** Added 4 executive telemetry cards on top of `/apps/purchaseOrder` (Total Orders, Pending Delivery, Fulfilled / Received, Procurement Volume ₹) updating in real-time.
  - **Interactive Status & Supplier Filtering:** Status pill tabs (`All`, `Sent`, `Partially Received`, `Received`, `Cancelled`), supplier dropdown selector, and multi-field text search.
  - **Multi-Item Order Issuance Wizard:** Dialog supporting multi-line procurement with product picking, cost auto-fill, unit quantity calculation, line total computation, and grand procurement totals.
  - **Formal A4 Printable Voucher:** Clean modal rendering A4 Purchase Order voucher with company branding, GSTIN, vendor address, shipping dock details, items breakdown, payment terms, authorized signatory, and print trigger.
  - **End-to-End Browser & API Validation:** Verified creating `PO-2026-00057` with live telemetry updates (Orders: 7, Volume: ₹23,500.00), modal rendering, voucher display, and status transitioning to `Received`.
  - **Production Build:** Vite production build passed with 11,726 modules transformed and 0 errors.

- **Material Returns Module Verification Gate:** ✅ **PASSED (100% Functional & Live)**
  - **Backend REST API & Schema Synchronization:** Fixed column mismatch where `PosDbService.cs` previously referenced nonexistent `debit_note_number` and `total_amount` columns. Synchronized queries and insertions with PostgreSQL `material_returns` table (`document_number`, `total_return_amount`, `material_return_id`, `return_reason`, `store_id`).
  - **Live Database Telemetry (`GET /api/material-returns/stats`):** Added live stats computing Total Returns, Total Debit Value ₹, Pending Credit Notes, and Expired Stock Claims directly from PostgreSQL.
  - **Transactional Stock Decrement:** Return note generation (`POST /api/material-returns`) executes within atomic database transactions, automatically decrementing physical stock quantities in `products` (e.g. `prd_01` stock decremented from 473.000 to 463.000).
  - **Reason Master & Multi-Criteria Filtering:** Dynamically queries `return_reasons` master table (`Expired Goods`, `Damaged Packaging`, `Quality Defect`, etc.) and filters returns by reason, supplier, status, or search query.
  - **Formal A4 Debit Note Printing:** Fixed `printDebitNote` in `printService.js` to render dynamic multi-line return items, vendor details, store address, GSTIN, and amount in words.
  - **Live Browser End-to-End Validation:** Verified creation of `MRN-2026-00017` with Almond Milk 1L (₹1,800.00 debit note), automatic metric updates (Total Notes: 4, Total Debit: ₹3,360.00), modal rendering, and voucher inspection.
  - **Production Build:** Vite production build passed with 11,726 modules transformed and 0 errors.

- **Vendors Module Verification Gate:** ✅ **PASSED (100% Functional & Live)**
  - **Backend REST API & Database Operations:** Built and verified complete CRUD and telemetry endpoints in `VendorsController.cs` and `PosDbService.cs`:
    - `GET /api/vendors`: Real-time querying with multi-field search (Name, VendorCode, City).
    - `GET /api/vendors/stats`: Live database telemetry computing Active Suppliers, Supply Cities, Linked Purchase Orders, and Inward Consignments.
    - `GET /api/vendors/{id}`: Single supplier profile lookup by UUID or vendor code.
    - `POST /api/vendors`: Sequential vendor registration (`VND-104`, `VND-105`, etc.) with city, PIN, phone, email, and contract terms.
    - `PUT /api/vendors/{id}`: In-place supplier profile modifications with database persistence.
    - `DELETE /api/vendors/{id}`: Safe soft-deletion (`record_status = 1`) archiving vendors from active procurement queries.
  - **KPI Metrics Telemetry:** Added 4 live summary cards on top of `/apps/vendor` (Active Suppliers, Supply Cities, Linked Purchase Orders, Inward Consignments) updating dynamically.
  - **City Filter Bar & Fast Search:** Real-time city filter pills (`All Cities`, `Pune`, `Mumbai`, `Nagpur`, `Nashik`, `Kochi`) generated dynamically from active supplier locations, plus debounced multi-field search.
  - **Supplier Profile Dossier:** Comprehensive inspection modal displaying contact dossier, premises address, commercial contract terms, and registration metadata.
  - **Interactive Registration & Editing:** Add/Edit dialog with validation, telephone formatting, and commercial terms configuration.
  - **Live Browser End-to-End Validation:** Verified creation of `VND-104` (*Supreme Beverage Bottlers*) and `VND-105` (*Heritage Spices & Seasonings*), dossier inspection, real-time metric updates (Active Suppliers: 5, Cities: 5), and table rendering.
  - **Production Build:** Vite production build passed with 11,726 modules transformed and 0 errors.

- **Customers & CRM Module Verification Gate:** ✅ **PASSED (100% Functional & Live)**
  - **Backend REST API & Database Operations:** Built and verified complete CRM endpoints in `CustomersController.cs` and `PosDbService.cs`:
    - `GET /api/customers`: Real-time querying with multi-field search (Name, MobileNumber, GSTIN).
    - `GET /api/customers/stats`: Live database telemetry computing Active Shoppers, B2B Tax Clients, Total Store Footfall / Visits, and Cumulative Lifetime Spend (₹).
    - `GET /api/customers/{id}`: Single customer profile lookup by ID.
    - `GET /api/customers/{id}/invoices`: Real-time cross-module lookup retrieving customer's recent sales invoice history from `invoices` table.
    - `GET /api/customers/by-mobile/{mobile}`: Instant lookup for checkout association.
    - `POST /api/customers`: Atomic customer profile creation with 10-digit mobile, GSTIN validation, and initial visit tracking.
    - `PUT /api/customers/{id}`: Customer profile modifications with database persistence.
    - `DELETE /api/customers/{id}`: Safe soft-deletion (`record_status = 1`) archiving shoppers from active directory while preserving financial invoice records.
  - **KPI Metrics Telemetry:** Added 4 live summary cards on top of `/apps/customer` (Active Shoppers, B2B Tax Clients, Total Footfall, Lifetime Value LTV ₹) updating dynamically.
  - **Category Filter Pills & Multi-State Dropdown:** Interactive filter pills (`All`, `Retail B2C`, `B2B GST`, `Frequent`, `High Spend`) with live counters, dynamic Indian state selection, and fast search.
  - **Shopper Profile Dossier Modal:** Comprehensive modal displaying shopper avatar, loyalty tier badge (`Platinum Elite`, `Gold Member`, `Silver Regular`, `Bronze Shopper`), key metrics (Lifetime Spend, Visits, AOV, Tax Category), contact & tax attributes, and the recent Sales Invoices ledger with direct invoice amounts, payment modes, and statuses.
  - **Interactive Registration & Editing:** Add/Edit dialog with 10-digit mobile validation, auto-uppercase 15-char GSTIN validation, state dropdown, and clean error states.
  - **Live Browser End-to-End Validation:** Verified filtering by B2B GST (Priya Patel), Jay Sharma's Dossier modal with real-time invoices ledger (`INV-2627-000114`, `INV-2627-000113`), registration of Vikram Malhotra (`cust_1791644739058`, Mobile `9820554433`, GSTIN `27AABCV9988K1Z5`), real-time metric updates (Shoppers: 5, B2B: 2), and persistence in PostgreSQL `customers` table.
  - **Production Build:** Vite production build passed with 11,726 modules transformed and 0 errors.

- **Reports & Financial Analytics Module Verification Gate:** ✅ **PASSED (100% Functional & Live)**
  - **Backend REST API & Database Aggregations:** Enriched and verified reports endpoints in `ReportsController.cs` and `PosDbService.cs`:
    - `GET /api/reports/daily-sales`: Grouped daily breakdown query with dynamic date filtering, calculating `Date`, `InvoicesCount`, `CashTotal`, `UpiTotal`, `CardTotal`, `TaxCollected`, and `GrandTotal` with summary totals and individual invoices retrieval.
    - `GET /api/reports/vendor-wise-sale`: Cross-joins `vendors` and active `invoices` with item parsing, reporting items sold, billed quantities, gross sales turnover, and 15% estimated retail margins.
    - `GET /api/reports/vendor-wise-expired-stock`: Analyzes perishable inventory batches (`is_exp_date = true`), mapping batch barcodes, days remaining, overdue status, cost price, and total loss values at risk.
    - `GET /api/reports/kpis` & `GET /api/reports/dashboard`: Executive sales metrics and inventory alert telemetry.
  - **Modernized Reports Hub (`/apps/reports`):** Created executive reporting portal with top summary metrics ribbon (Cumulative Billing ₹5,748.50, Invoices Audited: 17, Suppliers Monitored: 5, Stock Value at Risk: ₹43,500.00) and 3 interactive cards linking into Daily Sales, Vendor-Wise Sales, and Expired Stock reports.
  - **Modernized Daily Sales Report (`/apps/dailySales`):** Built 5-KPI metric cards strip (Gross Sales, Invoices Billed, Cash Collections, UPI Digital, Tax Collected), calendar date breakdown table, Date Filter selector, single-day invoice inspection dialog, and UTF-8 CSV export.
  - **Modernized Vendor-Wise Sales Report (`/apps/vendorWiseSale`):** Added 4 KPI cards (Suppliers Analyzed, Total Units Sold, Gross Sales Yield, Est. Margin 15%), location chip filters (Pune, Mumbai, Nagpur, Nashik, Kochi), multi-field search, sales share progress bars, and CSV export.
  - **Modernized Vendor-Wise Expired Stock Audit (`/apps/vendorWiseExpiredStock`):** Built 4 KPI cards (Batches Audited, Critical Overdue ≤ 3d, Expiring Soon 4–30d, Value at Risk), interactive filter chips (Critical Overdue, Expiring Soon, Safe Shelf), perishable stock table with FEFO status badges, direct Return button linking to Material Returns (`/apps/returns`), and CSV export.
  - **Live Browser End-to-End Validation:** Fully verified in live browser across all 4 report pages with live data, interactive single-day Invoices dialog, location filtering, and FEFO risk status filtering. Captured 4 high-resolution screenshots.
  - **Production Build:** Vite production build passed with 11,726 modules transformed and 0 errors.

- **Store Settings & Configuration Module Verification Gate:** ✅ **PASSED (100% Functional & Live)**
  - **Backend REST API & Database Operations:** Built and verified complete settings and tax endpoints in `SettingsController.cs`, `StoresController.cs`, `TaxRatesController.cs`, and `PosDbService.cs`:
    - `GET /api/settings/store-profile` & `GET /api/stores/profile`: Retrieves active store outlet configuration from PostgreSQL `stores` table.
    - `PUT /api/settings/store-profile` & `PUT /api/stores/profile`: Transactional store profile updates with persistence across Name, LongName, Address, Mobile, Phone, Email, GSTIN, FSSAI, State, Country, InvoicePrefix, ReceiptFooterText, PaperSize, and EnableWhatsAppReceipt.
    - `GET /api/tax-rates`: Retrieves all statutory GST tax slabs ordered by rate.
    - `POST /api/tax-rates`: Atomic registration of custom GST tax slabs with automatic 50/50 CGST and SGST splits into PostgreSQL `tax_rates` table.
  - **Modernized Store Settings Interface (`/apps/settings`):**
    - **Tab 0 (Store Profile):** Executive outlet branding card with avatar, GSTIN, FSSAI license numbers, state selector, landline, contact email, and Save Profile action.
    - **Tab 1 (GST Tax Slabs):** Statutory GST master table, active tax slab chips, and Add Slab modal with auto-split CGST/SGST calculation.
    - **Tab 2 (Receipt & Printing):** Thermal paper size selector (80mm, 58mm, A4), invoice prefix configuration, return policy footer editor, automated WhatsApp dispatch toggle, and a **Live Thermal Receipt Slip Mockup** updating in real time.
    - **Tab 3 (WhatsApp Gateway):** OpenWA Microservice connection card with live embedded Smartphone QR Code Pairing Station, auto-refresh pairing code generator, 4-step pairing instructions, battery telemetry (`92%`), and an interactive Live Receipt Dispatcher & Diagnostics simulator with instant test message sending.
  - **Live Browser End-to-End Validation:** Fully verified in live browser across all 4 settings tabs. Saved store profile modifications, registered new `GST 3% Gold / Silver` slab (verified in PostgreSQL `tax_rates` table), inspected live thermal receipt mockup, verified live QR code rendering inside the app and on standalone dashboard (`:2886`), refreshed pairing QR, and dispatched test WhatsApp receipt to `+91 9820554433` (`wamid.1791652284409_3vf04`). Captured high-resolution verification screenshots.
  - **Production Build:** Vite production build passed with 11,726 modules transformed and 0 errors.

- **Users & Roles Module Verification Gate:** ✅ **PASSED (100% Functional & Live)**
  - **Backend REST API & Database Operations:** Built and verified complete staff credential and RBAC security endpoints in `UsersController.cs` and `PosDbService.cs`:
    - `GET /api/users`: Real-time querying retrieving all active staff accounts from PostgreSQL `users` table.
    - `GET /api/users/stats`: Live database telemetry computing Total Active Staff, Administrators, Counter Cashiers, and Inventory Officers directly from PostgreSQL.
    - `POST /api/users`: Atomic staff onboarding and account creation with unique ID generation, store branch assignment, role binding, and persistence in PostgreSQL `users`.
    - `PUT /api/users/{id}`: Full staff profile modifications with database persistence.
    - `PUT /api/users/{id}/role`: Dynamic role promotion/reassignment with immediate database sync.
    - `DELETE /api/users/{id}`: Safe soft-deletion (`record_status = 1`) revoking staff access.
    - `GET /api/users/permissions-matrix`: Retrieves granular 12-module RBAC permissions matrix from PostgreSQL `permissions_matrix` table, with robust JSON parsing in frontend service layer.
    - `POST /api/users/permissions-matrix/bulk`: Bulk transactional persistence updating module-level permissions across all roles into PostgreSQL `permissions_matrix` (`admin_perm`, `cashier_perm`, `inventory_perm`).
  - **Modernized User Management & RBAC Security Interface (`/apps/users`):**
    - **Top Metric Strip (4 Executive KPI Cards):** Total Active Staff (4 personnel), Administrators (1 full governance), Counter Cashiers (2 POS & billing), and Inventory Officers (1 stock control) updating dynamically from database queries.
    - **Security & Counterparty Access Policy Alert:** Clear visual alert emphasizing that counterparty vendors have zero login credentials to the POS terminal and back-office.
    - **Tab 0 (Staff Accounts Directory):**
      - Search bar with clear button and real-time multi-field search.
      - Role filter chips (`All Staff`, `Admins`, `Cashiers`, `Inventory`, `Active Only`).
      - Staff accounts table with avatar initials, role badge with color coding, store branch location, active status indicator, last login timestamp, and action buttons.
      - Invite Staff Member modal with input validation (Full Name, Corporate Email, Assigned Role, Branch Store Assignment).
      - Edit Role / Credentials modal and Deactivate Staff confirmation dialog.
    - **Tab 1 (Granular RBAC Permissions Matrix):**
      - Full 12-module permission matrix with color-coded column headers (Admin, Cashier, Inventory Manager).
      - Admin full control badge; interactive checkbox toggles for Cashier and Inventory Manager.
      - Dirty changes warning banner with animated "Save Matrix Changes" button.
      - Real-time synchronization persisting matrix modifications to PostgreSQL.
  - **Live Browser End-to-End Validation:** Fully verified in live browser:
    - Inspected top KPI cards and security banner.
    - Onboarded new staff member *Ananya Deshmukh* (`ananya@dailymart.in`, Cashier, DailyMart Superstore Pune) with immediate appearance in table and verified database persistence (`user_1791649990418` in PostgreSQL `users`).
    - Verified dynamic metric updates (Staff: 4, Cashiers: 2).
    - Switched to Tab 1, modified Dashboard permission for Cashier, saved changes, and verified persistence in PostgreSQL `permissions_matrix` table.
    - Captured 3 high-resolution browser screenshots.
  - **Production Build:** Vite production build passed with 11,726 modules transformed and 0 errors.

---

## 4. Final Comprehensive Project Audit Summary (All 12 Modules Complete)

All 12 modules requested by the user have been systematically audited, enhanced, and verified across the entire stack (**React Frontend + ASP.NET Core Web API + PostgreSQL Database**):

| # | System Module | URL Route | Core Capabilities | Full Stack Status |
| :-: | :--- | :--- | :--- | :---: |
| 1 | **Sales Invoices** | `/apps/invoice` | Invoices registry, GST tax analysis, 80mm/A4 printing, soft-cancel stock reversal, CSV export | ✅ **100% Operational** |
| 2 | **Executive Dashboard** | `/dashboard` | Real-time revenue telemetry, counter payment split, AOV, cross-module fast navigation | ✅ **100% Operational** |
| 3 | **POS Billing Terminal** | `/apps/bucket` | Barcode scanning, cart calculation, hold/resume buckets (`staged_buckets`), checkout, auto stock decrement | ✅ **100% Operational** |
| 4 | **Product Catalog** | `/apps/product` | Real-time inventory telemetry, multi-category tabs, slide-out drawer, thermal barcode/QR sticker modal, CSV export | ✅ **100% Operational** |
| 5 | **Material Inward** | `/apps/materialInward` | Inward dockets registry, PO vs Direct inward wizard, batch expiry rules, stock increment, QR labels | ✅ **100% Operational** |
| 6 | **Purchase Orders** | `/apps/purchaseOrder` | Multi-item procurement wizard, supplier selector, PO status workflow, formal A4 printable PO voucher | ✅ **100% Operational** |
| 7 | **Material Returns** | `/apps/returns` | Vendor debit notes, return reason master, transactional stock decrement, formal A4 printable debit note | ✅ **100% Operational** |
| 8 | **Vendors Directory** | `/apps/vendor` | Supplier registry, city filter pills, supplier dossier modal, commercial terms, active PO/Inward links | ✅ **100% Operational** |
| 9 | **Customers & CRM** | `/apps/customer` | Shopper directory, loyalty tiers, B2B GSTIN validation, recent sales invoice ledger, shopper dossier modal | ✅ **100% Operational** |
| 10 | **Reports & Analytics** | `/apps/reports` | Reports hub, Daily Sales report, Vendor-Wise Sales report, Vendor-Wise Expired Stock FEFO audit, CSV exports | ✅ **100% Operational** |
| 11 | **Settings & Tax Slabs** | `/apps/settings` | Store profile branding, GST tax slab master with 50/50 split, receipt sizing, live thermal receipt slip mockup, WhatsApp gateway | ✅ **100% Operational** |
| 12 | **Users & Roles** | `/apps/users` | Staff directory, role badges, branch assignments, invite staff modal, granular 12-module RBAC permissions matrix | ✅ **100% Operational** |

---

## 5. Hardening & Cloud-Readiness Phases

### Phase 1: Database Schema & Migration Hardening (COMPLETE & VERIFIED)
- Applied Migration `006_label_units_and_cloud_readiness.sql` to `pos_billing_db`:
  - `label_units` table for serialized unit tracking (`id`, `store_id`, `product_id`, `batch_id`, `grn_id`, `code` UNIQUE, `status`, `sold_invoice_id`, `created_at`).
  - `wa_auth_state` table for PostgreSQL-backed WhatsApp Baileys session storage on ephemeral cloud hosts.
  - Added store-level thermal printer label calibration columns (`label_paper_width`, `label_printer_offset_x`, `label_printer_offset_y`) to `stores`.
  - Added strict check constraints and composite indexes.
  - Backup & restore PowerShell scripts (`backup.ps1` and `restore.ps1`) verified against PostgreSQL 18.

### Phase 2: Backend Architecture & Business Integrity (COMPLETE & VERIFIED)
- `BaseApiController`: Strictly derived `storeId` from verified JWT claims; eliminated fallback vulnerabilities.
- `Program.cs`: Fixed-window rate limiting on `/api/auth/login` (10 req/min), ForwardedHeaders for reverse proxies, dev-only Swagger, and security headers.
- `ReportsController`: Restricted to Admin and Inventory Manager roles (403 verified for Cashier).
- `WhatsAppController`: Role-authorized, API secret protection, outbox queue table, and `OpenWA:Enabled=false` clean disable flag with `wa.me` links.
- `DatabaseMigrator`: Supported `Migrations:SkipCreateDatabase` and `Migrations:AutoMigrate` for managed Supabase pools.
- `LabelsController`: Implemented `GET /api/labels/{code}` and `GET /api/labels` with pagination and status checks.
- `PosDbService`:
  - `CreateMaterialInwardAsync`: Server-side expiry calculation (`GRN date + ShelfLife days`), past date rejection, transactional `label_units` insertion.
  - `CreateInvoiceAsync`: `SELECT ... FOR UPDATE` row locks, server-side GST & rate recalculation, atomic `Sold` status update with `sold_invoice_id`.
  - `CancelInvoiceAsync`: Restores `label_units` to `InStock` and increments batch inventory.
- Tests: `dotnet test Backend.Tests/Backend.Tests.csproj` (35 Passed, 0 Failed, 0 Warnings).

### Phase 3: QR Labels & POS Scan Flow (COMPLETE & VERIFIED)
- `labelHelper.js`: Standardized format `<ProductNumber>-<BatchNo>-<Serial:D3>` (max 40 chars). Strict parser supporting canonical codes, whitespace trimming, lowercase normalization, and legacy JSON payload unwrapping.
- `printService.js`:
  - Rewrote `printBarcodeLabels` with isolated iframe printing.
  - Exact `@page { size: ${width}mm ${height}mm; margin: 0; }` preventing page overflow on continuous rolls.
  - Sizing presets: `50x30` (standard retail default), `50x25` (small), `58x40` (medium), `80x50` (shelf), and custom mm.
  - Printer calibration offsets (`offsetX`, `offsetY`) via CSS translate.
  - Strict QR payload: canonical label code string only (NEVER JSON) with Error Correction M.
  - A4 sheet multi-label printing with computed columns and cut guides.
  - Added `printTestLabel` for alignment calibration.
- `MaterialInward.jsx`:
  - Integrated `labelService.getLabels` to fetch actual persisted PostgreSQL `label_units` immediately after inward creation.
  - Step 3 preview with QR code, expiry, bold MRP, and label size selector.
  - Docket detail view dialog with "Reprint Labels" (Thermal Sticker / A4 Sheet).
- `PosTerminal.jsx`:
  - Scanner auto-focus and hardware keyboard wedge buffer.
  - Serialized unit scan processor: looks up `GET /api/labels/{code}`, rejects duplicate scans of same unit with warning, rejects already-sold units with error toast, and falls back to plain product barcode search.
  - Synthesized Web Audio API sound cues (`posAudio.playSuccessBeep()`, `playWarningBeep()`, `playErrorBeep()`).
  - Serialized items displayed with distinct chip and locked quantity (`1 Unit`).
- Tests: `npm test` in `POSUI` (16 tests passed), `npm run build` (0 errors).

### Phase 4: Frontend UX & Decluttering (COMPLETE & VERIFIED)
- **POS Cart Decluttering & Sticky Layout (`PosTerminal.jsx`)**:
  - Right pane container height locked to `calc(100vh - 96px)` on desktop/tablets (`>=900px`) with `overflow: hidden`, eliminating page-level scrollbars.
  - Scrollable cart items list (`flex: 1 1 auto`, `overflowY: auto`, `minHeight: 0`).
  - Pinned sticky bottom panel (`flexShrink: 0`, `borderTop: 1px solid #E2E8F0`, `bgcolor: #FFFFFF`) keeping the Grand Total, CGST/SGST breakdown, Cash/UPI tender calculator, and Hold (`F8`) & Generate Invoice (`F9`) buttons permanently visible without scrolling.
  - Touch-friendly tap targets: Stepper (`+`/`-`) and Delete buttons enlarged to 32x32px with rounded hover surfaces for touchscreen POS registers.
- **Held Buckets UX Polish**:
  - Removed duplicate horizontal chip row crowding the cart header.
  - Sleek `Held (N)` button with `F7` shortcut chip triggering the dedicated management dialog, plus a single-click `⚡ Resume BKT-01` chip when 1 cart is on hold.
- **Global Command Palette / Fast Search (`CommandPaletteDialog.jsx` & `MainLayout.jsx`)**:
  - Global `Ctrl+K` and `Cmd+K` keyboard shortcut opening a modal command palette dialog.
  - Topbar action trigger button with responsive mobile/desktop variants.
  - Real-time search across Quick Actions (New Bill, New GRN, Create PO, Add Product, etc.) and Navigation Pages.
  - Keyboard navigation (`↑`, `↓`, `↵ Enter`, `Esc`) and role-based action filtering.
- **Interactive Admin Onboarding Checklist (`Dashboard.jsx`)**:
  - Real-time setup verification for Store Profile & GSTIN, Tax Slabs, Product Catalog, Vendor Directory, WhatsApp Gateway, and First POS Sale.
  - Visual progress bar (`X of 6 Completed`), direct action buttons to configuration screens, and persistent dismiss state in `localStorage`.
- **Validation**:
  - `npm test`: 16/16 tests passing.
  - `npm run build`: Vite production build passed in 28.57s (0 errors).
  - `dotnet test`: 35/35 .NET tests passing (0 failures).

### Phase 5: Production Hardening & Free-Tier Deployment (COMPLETE, 2026-11-19)
- Target: Frontend on Vercel, backend on Render, database on Supabase pooler, PostgreSQL-backed WhatsApp Baileys session storage.
- **Secrets:** No hard-coded fallbacks. `StartupSecrets` refuses to start without `Jwt:Key` and the OpenWA key, and rejects placeholder or public values outside Development. Verified live: Production with no key exits, and Production with the placeholder key exits.
- **OpenWA:** Mandatory API key on all non-health routes (verified 401 with no key or a wrong key, 200 with the right key). Localhost-only pairing dashboard with a CSRF guard. `wa_auth_state` session store via `WA_AUTH_STORE=postgres`.
- **Rate limiting:** Per-client login limit (verified 429 on the 11th attempt per minute) plus a global per-user/IP limit.
- **Deployment:** `render.yaml`, `POSUI/vercel.json`, fixed `docker-compose.yml` OpenWA URL and secrets.
- **Run script:** `run-all.ps1` pre-flight checks.
- **Validation:** `dotnet test` 48/48 passing, `npm test` 20/20 passing, live backend login/products/WhatsApp-status checks passing.
- **CR-008:** `pg@8.23.1` installed in OpenWA. The PostgreSQL session store was round-trip tested against `pos_billing_db`, and the gateway was started in Postgres mode.
- **Pending:** a real phone pairing in Postgres mode followed by a restart (needs a phone).

### Phase 6: Live Deployment, Role Tightening & Faster Load (2026-11-29)
- **Live:** frontend https://dailymart-pos-ashy.vercel.app, API https://dailymart-pos-api.onrender.com, OpenWA https://dailymart-openwa.onrender.com, database on the Supabase pooler.
- **Roles:** WhatsApp pairing/QR/reset/outbox and customer deactivation need Admin or Store Manager. Verified locally: cashier gets 403, admin gets 200, and cashier status and receipt sending still work.
- **Errors:** `/api/health` and WhatsApp gateway errors no longer return exception text.
- **Frontend:** route-level lazy loading, main bundle 964 kB → 49 kB. All 15 routes rendered as admin in the browser with no console errors, and the cashier customer list hides the deactivate button.
- **Validation:** `dotnet test` 60/60, `npm test` 20/20, `vite build` clean.
- **Cold starts (2026-11-30):** the frontend retries reads and sign-in on 502/503/504 while the idle Render API starts, and the login page wakes the API early. Verified against a simulated cold start (3× HTML 502, then success). `npm test` 25/25, `vite build` clean.
- **Inward history & scanning (2026-11-30):** history paged and searched in SQL; all 55 local dockets reachable (3 pages, oldest `inw_01` found by search). A scan now makes 1 server call instead of 2 (about 10 when typed into the box), and the product grid is memoized (about 27 → 9 ms per character, production build). `dotnet test` 61/61, `npm test` 25/25, `vite build` clean.
- **Optional expiry & stock integrity (2026-12-14):**
  - Inward no longer asks for or stores an expiry for products without "Has expiry date". Verified in the browser: "No expiry" in step 2, null batch expiry via the API, and the label sold at the POS.
  - Multi-agent QA (black-box API tests, white-box backend review, frontend review) found about 30 bugs; fixes and migrations 009/010 are listed in CHANGELOG 2.3.0.
  - Browser checks: triple F9 created one invoice; F8 twice held one bill; discarding it restored stock exactly; invoice list shows all bills.
  - Retest rounds 2 and 3: the white-box re-review found 10 regressions, and black-box API rounds confirmed fixes for 16 + 9 targeted checks; all were fixed except the known limitations in CHANGELOG 2.3.0. The product edit form loads values again.
  - `dotnet test` 79/79, `npm test` 25/25, `vite build` clean.
- **Full test pass (2026-12-12):** black-box sweep of 306 API calls across 4 roles plus edge cases (quantities, tampered prices, tokens, WhatsApp numbers), white-box review, and phone/desktop layout checks. Fixed 500s on overlong text, zero/negative checkout quantities, WhatsApp fallback number, HTML injection in printing, phone layout, and demo logins on the live sign-in page. `dotnet test` 63/63, `npm test` 26/26, `vite build` clean.
- **Stock holds on the server (2026-12-12):** new `stock_holds` table (migration 008) records stock held by carts; releases are capped at what is held and checkout no longer trusts `isStockPreDeducted`. Verified over HTTP as a cashier: a release of 50 with nothing held left stock at 28, and an oversell with the flag set got 409. `dotnet test` 66/66.
- **Delete store branches (2026-12-14):** admin-only soft delete with in-use checks. Verified in the browser (a QA branch was deleted and left the list; Mumbai was refused with "5 active user(s)…"; a cashier gets 403). `dotnet test` 85/85, `npm test` 26/26, `vite build` clean.
- **Tablet & phone POS (2026-12-14):** full-screen POS mode, cart beside products on tablets, touch-sized controls, home-screen app opens full screen. Checked at 1024×768, 768×1024 and 375×812; no page overflows sideways at tablet or phone width. `npm test` passes, `vite build` clean.
- **Scanner speed & label expiry (2026-12-14):** labels print EXP only for real expiry dates; camera opens at once in HD with autofocus and a large read area; label scans reserve in parallel with the lookup. Checked by scanning in the POS: good packet added (~130 ms warm), repeat refused, expired packet blocked with its hold released, sold packet refused; clearing the cart restored stock. Real-camera reading still to be tried on a device. `npm test` passes, `vite build` clean.
- **Presentation demo data (2026-12-14):** migration 011 adds a month of realistic Mumbai-store activity. Applied locally: dashboard shows about ₹1.28 lakh across 443 paid bills; a demo label scanned and billed cleanly; expiry and vendor reports populated. `dotnet test` 85/85, `npm test` 26/26.
- **Scanner fallbacks (2026-12-14):** clear camera error messages, plain-settings retry, "Scan from photo" with multi-size retry (all 24 test QR sizes read, up from 13), quiet zone on printed label QR codes. Laptop camera was blocked by Windows "Let desktop apps access your camera" being off. `npm test` 26/26, build clean.

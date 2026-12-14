# Changelog & Version History: POS & Billing System

All notable changes to the POS & Billing System are documented in this file in adherence with Semantic Versioning.

---

## [2.3.5] - 2026-12-14 (Scanner Fallbacks and Clearer Camera Errors)

### Fixed
- **Camera errors say what to do:** a blocked camera, a camera in use by another app, no camera, or a non-https page each get their own message, including the Windows "Let desktop apps access your camera" switch. Retry restarts the camera.
- **Camera start falls back:** if a camera refuses the HD/autofocus request, the scanner starts again with plain settings instead of failing.
- **Printed label QR codes have a white border** (quiet zone), which cameras need to find the code.

### Added
- **Scan from photo** in the camera scanner: take or choose a photo of a barcode or label QR when there is no live camera feed. A photo the decoder misses is retried at several sizes.
- Simulate-scan chips now use demo store barcodes.

---

## [2.3.4] - 2026-12-14 (Presentation Demo Data)

### Added
- **Demo data for the Mumbai store** (migration `011_presentation_demo_data.sql`): 7 Maharashtra suppliers, 25 customers (2 with GSTIN), 40 everyday grocery products across dairy, bakery, fruit & vegetables, staples, beverages, snacks, personal care, household and masala, with stock batches, shelf labels and a full stock ledger. Also 30 days of bills (cash, UPI and card, a few cancelled), purchase orders in every status, goods inwards, vendor returns, and a few expired and near-expiry lots for the expiry report.
- Only adds rows: existing records and logins are untouched and no users are created. Product stock always equals what is left in its batches. It runs once, and skips itself if the Mumbai store is missing or a demo supplier code is already taken.

---

## [2.3.3] - 2026-12-14 (Faster Scanner, No Expiry on Non-perishable Labels)

### Fixed
- **Labels of non-perishable products no longer show an expiry.** The printed label always had an "EXP:" line, reading "NONE" (inward) or "Non-perishable" (catalog). Now the line is printed only when there is a real expiry date; the inward label previews drop "Exp: None" too.
- **Camera scanner reads the latest cart.** The scanner kept the screen's state from when the camera started, so the "already in cart" check and the Beep / Continuous switches went stale while scanning.

### Changed
- **Faster camera scanning:** the rear camera opens straight away (the camera list is read afterwards), runs in HD with continuous autofocus so small label QR codes read, and reads most of the frame instead of a small box. The scanner's code is fetched in the background, so the Camera button opens it at once.
- **Faster label scans:** when the product is already on screen, the packet is reserved while its label is looked up (one round trip instead of two). If the lookup shows it can't be sold (expired), the hold is let go. A warm scan reaches the cart in about 130 ms locally.

---

## [2.3.2] - 2026-12-14 (Tablet & Phone POS)

### Added
- **Full-screen POS:** a "Full screen" button in the POS toolbar hides the header and menu (and the browser's own bars where the browser allows), so the products and cart use the whole tablet screen. "Exit full screen", Esc or leaving the POS turns it off.
- **Add to home screen:** on a tablet or phone, the site can be added to the home screen and then opens full screen like an app.

### Changed
- **POS on tablets:** the cart stays beside the products in portrait and landscape (before, portrait put it below the products), and the screen fills the height exactly, with no page scroll. On the POS, the side menu folds to icons on tablet-sized screens.
- **Touch-friendly:** bigger tap targets on touch screens; keyboard-shortcut hints (F2, F8, F9…) are hidden on touch screens and narrow windows, so buttons don't get cut off.
- **Phones:** products show two per row; cart rows and product cards wrap instead of spilling over the edge.

---

## [2.3.1] - 2026-12-14 (Delete Store Branches)

### Added
- **Admins can delete a store branch** from Settings → Store Profile ("Delete branch", with a confirmation). It is a soft delete: the branch leaves the store list, while its invoices, stock and documents are kept.
- The server (`DELETE /api/stores/{id}`, Admin only) refuses while the branch is still in use, with a clear message: the last active store, users assigned to it, held bills, or stock in open carts. The outlet the terminal is billing from can't be deleted from the UI.

### Tests
- Integration test for the delete rules (85 backend tests).

---

## [2.3.0] - 2026-12-14 (Optional Expiry & Stock Integrity)

### Changed
- **Expiry is optional per product.** A product with "Has expiry date" off gets no expiry on inward: step 2 shows "No expiry", the batch is saved with a null expiry (migration 009 makes `stock_batches.expiry_date` nullable and clears it for those products), and labels print "NONE". Turning the flag off on a product clears its batch expiries; turning it on dates open batches today + shelf life.
- Product stock can only change through opening stock, inward, sales and returns. The stock field is read-only when editing, and new products start at 0 instead of 50.

### Fixed (found by black-box API tests and white-box review)
- **Stock could be created or skipped from the client.** Builds on the 2.2.5 `stock_holds` ledger: reserve, release, release-all, bucket discard and checkout all go through it, with labels checked against store and product.
- **Labels:** reserving checks that the label is in this store, matches the product and is in stock (else 409), and the same label can't be in a cart twice.
- **Checkout** uses the store profile from the database, rejects zero, negative and fractional piece quantities, and never sells an expired batch.
- **Idempotency:** keys are scoped per store and user, and a concurrent repeat gets 409.
- **Inward** recorded the ordered quantity instead of the received quantity. JSON field lookup now follows the caller's priority.
  - Empty inwards and unknown vendors are rejected, and a PO can't be received twice concurrently.
  - Label count can't exceed received units, and label code clashes surface as 409 instead of being skipped.
- **Purchase orders:** totals are computed on the server and lines are validated. Status changes are whitelisted (Received and Cancelled are final).
- **Material returns** check stock, take from batches FEFO, mark labels Returned and value the return at batch cost.
- **Cancellation** needs Admin, Store Manager or Manager. A second cancel returns 400.
- **Document numbers** are unique per store, not globally (migration 010).
- **Database errors:** foreign-key, check and length errors return 400 without database detail.
- **Dates:** database dates use India time (`Timezone=Asia/Kolkata`), and the frontend no longer uses UTC dates for "today", ranges and file names.
- **POS:**
  - pressing F9 or F8 repeatedly creates one invoice or one held bill (verified: triple F9 → 1 invoice);
  - one idempotency key per cart;
  - a held bill is only shown once the server saved it;
  - reserve errors show the server's reason.
- **Inward** "Confirm inward" can't be submitted twice.
- **Invoices:** the list loads every invoice in the range instead of the latest 50.
- **Returns:** decimal quantities for loose goods, and the quantity can't exceed stock.
- **Reports:** Daily Sales keeps all dates in the filter after one is picked, and the expiry report says "Expired" for overdue batches.
- **Config:** the hard-coded fallback database connection string was removed.
- **Round 2/3 retest fixes:**
  - PO and MRN lookups by document number stay within the user's store, and status updates act on the resolved row only.
  - A product update that leaves out `IsExpDate` keeps it (and its batch expiries).
  - Checkout uses the database's India date, and stock expiring today counts as expired. Inward rejects an expiry of today or earlier, and the date picker starts tomorrow.
  - Checkout and reserve reject unknown labels and labels of other products.
  - Product rows are locked in a fixed order (no deadlock between carts).
  - The invoice date filter uses India calendar days.
  - The idempotency check runs again after claiming the key.
  - A return marks only the labels it names, never more than the units returned.
  - Repeated supplier batch numbers get per-GRN label codes.
  - Product ids no longer collide when two are created in the same millisecond.
  - The product edit form no longer opens blank (Formik `enableReinitialize` was undoing the loaded values).

### Tests
- 18 new regression tests (`StockIntegrityTests`): 84 backend tests with the 2.2.5 hold tests.

### Known limitations
- Stock holds are pooled per store and product, not per cart. Stock totals stay correct, but one cart's checkout can use another cart's hold.
- Reserving doesn't check expiry; checkout does.
- Customers are shared across stores.
- `%` and `_` in some searches act as wildcards.
- A tax rate outside the slabs is saved as 5%.

---

## [2.2.5] - 2026-12-12 (Stock Holds Checked on the Server)

### Security
- **Staff could raise stock without a sale, or sell past the stock check.** A cart's stock hold lived only in the browser, so the server trusted any "release" call (adding stock back that was never taken) and skipped the stock check for any checkout that said its stock was already taken off (`isStockPreDeducted`). The server now keeps its own record of held stock in a new `stock_holds` table (migration 008, additive only, filled from the carts on hold at upgrade time). Releases, release-all and discarding a held cart give back at most what is held; checkout uses held stock first and checks and deducts the rest from the shelf, ignoring the client's flag.

### Tests
- Three new integration tests (release can't add unheld stock, the pre-deducted flag can't skip the stock check, checkout uses held stock first). `dotnet test` 66/66; black-box sweep of 306 calls still clean.

---

## [2.2.4] - 2026-12-12 (Full Test Pass: Safer Input, Printing and Phones)

### Fixed
- **Overlong text crashed saves with a 500.** Categories, products, stores, tax rates and vendors returned a server error for text longer than the column. Database input errors (too long, number too large, missing required field, missing related record, invalid value) now return 400 with a plain message.
- **Checkout accepted zero or negative quantities** and silently billed them as 1. They are now rejected.
- **WhatsApp receipts with no number went to a hardcoded test number.** The API now requires a valid 10-digit mobile (or 91 + 10 digits) and caps the message at 4000 characters.
- **Printed receipts, invoices, labels and debit notes ran HTML from stored text** (a product or customer name could inject script into the print frame). All printed text is now escaped.
- **The app was hard to use on phones.** The side menu now slides over the page on small screens and closes after a tap, page padding shrinks, and the product and settings tables scroll sideways instead of being cut off.
- **A blank white page after each deploy.** Anyone who had the app open when a new version went live got an empty page on the next screen they opened, because that screen's file from the old version no longer exists. The app now reloads itself once to pick up the new version, and any screen that still fails shows a Reload button instead of a blank page.
- **The POS UPI payment QR paid a placeholder ID (`store@upi`).** A customer scanning it would not pay the shop. The QR now uses the shop's own UPI ID from `VITE_STORE_UPI_ID`, and is hidden with a short note until that is set.
- **On phones the cart was below every product.** A bar at the bottom of the POS now shows the item count and total, with a View cart button.
- **The live sign-in page prefilled demo logins that don't exist in production.** Demo accounts now show only in local development, or when `VITE_SHOW_DEMO_LOGINS=true`.

### Performance
- The camera scanner loads only when it is opened: the POS terminal chunk went from 405 kB (118 kB gzip) to 63 kB (17 kB gzip).

### Build & CI
- Pinned `Microsoft.Bcl.Cryptography` 10.0.16 to clear advisory GHSA-jhxf-6qff-p2jg, which failed the warnings-as-errors build (CR-009).
- CI now migrates the test database before running backend tests.

### Tests
- `dotnet test` 63/63, `npm test` 26/26, API end-to-end tests 5/5. A black-box sweep of 306 calls across 4 roles found no 500s and no reply slower than 500 ms; role limits held (cashier and inventory get 403 where expected, anonymous 401).

---

## [2.2.3] - 2026-12-12 (WhatsApp Gateway Stays Up)

### Fixed
- **OpenWA exited with status 1 when the database connection dropped.** The `pg` pool had no `error` listener, so an idle connection closed by Supabase (pooler restart, network blip, or the free project being paused) crashed the process. A failed WhatsApp credentials write was also an unhandled rejection. Both are now logged and the pool reconnects.
- On startup OpenWA retries the database for about two minutes before giving up, instead of exiting on the first failure.

### Operations
- Supabase pauses free projects after 7 days without activity, which takes down both the API and OpenWA. Restore the project from the Supabase dashboard, then redeploy any service whose deploy failed while it was paused.

---

## [2.2.2] - 2026-11-30 (Inward History & Faster Scanning)

### Fixed
- **Inward docket history hid older dockets.** The history tab loaded one page of 50 and had no paging, and search only filtered those 50. The history is now paged and searched in SQL (`GET /api/material-inward/history`), with page controls (10/25/50/100 per page). Search covers docket ID, vendor and PO across every docket, and a typed `%` or `_` matches literally. "Export Register" now exports every docket, not just the first 50.

### Performance
- **POS scanning.**
  - The product search waits until typing pauses (250 ms) and ignores out-of-order replies. Before, a scanner typing a 13-digit code fired a search for every character.
  - Plain barcodes are matched against the loaded catalog. A scan now makes one server call (the stock reservation, which still enforces stock) instead of two.
  - The product grid is memoized, so typing into the scan box no longer redraws every card: about 27 ms → 9 ms per character in the production build.
  - The camera scanner uses the browser's native BarcodeDetector where available, runs at 25 fps, and starts 250 ms sooner.

### Tests
- Integration test for history paging, search, wildcard escaping and store isolation (61 backend tests).

---

## [2.2.1] - 2026-11-30 (Cold-Start Resilience)

### Fixed
- After the free Render backend had been idle, the first requests failed with "Request failed with status 502". That 502 comes from the hosting edge while the API starts. Reads (GET) and sign-in now retry on 502/503/504 or a network error, with backoff (2, 4, 8, 15, 20 s). Writes such as checkout are never retried, so they can't be applied twice. If the server is still starting after that, the user sees a clear "server is waking up" message instead of a raw status code.
- The login page pings `/api/health` when it opens, so the backend is already waking while the user types.

### Tests
- 5 retry-policy tests (25 frontend tests total). Verified locally against a simulated cold start: sign-in survived three 502s and reached the dashboard.

---

## [2.2.0] - 2026-11-29 (Role Tightening & Faster Load)

### Security
- WhatsApp pairing, QR, unlink (`reset`) and outbox endpoints now need Admin or Store Manager. Before this, any signed-in cashier could link the store's WhatsApp gateway to their own phone or unlink it. Status and receipt sending stay open to cashiers.
- Deactivating a customer (`DELETE /api/customers/{id}`) now needs Admin or Store Manager, and the button is hidden for other roles.
- The public `/api/health` endpoint and WhatsApp gateway errors no longer return raw exception text. Details go to the server log, and gateway failures return 502 with a generic message.

### Performance
- Each screen is lazy-loaded as its own chunk. The main bundle drops from 964 kB to 49 kB, so the login page no longer downloads the whole app.

### Tests
- 9 role-authorization tests (60 backend tests total).

---

## [2.1.0] - 2026-11-19 (Production Hardening & Free-Tier Deployment)

### Security
- Removed all hard-coded JWT and OpenWA secret fallbacks. New `StartupSecrets` stops the backend at boot if `Jwt:Key` (min 32 chars) or the OpenWA key is missing, or if a placeholder or publicly known value is used outside Development. Dev-only values moved to `appsettings.Development.json`.
- OpenWA now rejects every non-health request without the correct `x-api-key`. Before this, a request with no key at all was accepted. The pairing dashboard binds to `127.0.0.1`, uses same-origin endpoints, and its POST calls need an `X-Requested-With` header (CSRF guard).
- Global per-user/per-IP rate limit (`RateLimiting:PermitPerMinute`, default 300). The login limit is now per client instead of shared by every user.
- `ReverseProxy:TrustForwardedHeaders` flag so that, behind Render, rate limits see real client IPs.
- In Production, seeded staff accounts no longer keep migration 005's shared demo password hash, which is public in this repo. Startup sets each one from `SEED_*_PASSWORD`, or disables that login when none is configured.

### Added
- PostgreSQL-backed WhatsApp session store (`OpenWA/src/pgAuthState.js`, table `wa_auth_state`), selected with `WA_AUTH_STORE=postgres` or by setting `DATABASE_URL`. Uses the `pg` driver (CR-008).
- `render.yaml` (backend + OpenWA web services) and `POSUI/vercel.json` (SPA routing + `/api` proxy to Render).
- `run-all.ps1` pre-flight checks: free ports, PostgreSQL reachable, `node_modules` present. Paths are now relative to the script.
- 10 backend tests for secret validation (48 total).

### Fixed
- `docker-compose.yml` set `OpenWA__BaseUrl`, which the backend never reads, so in Docker the backend called `localhost` instead of the `openwa` container. It now sets `OpenWA__Url`, passes `OPENWA_API_KEY` to OpenWA, and requires both secrets from `.env`.
- OpenWA honours `AUTH_DIR` and loads `.env` (both were documented but ignored).

---

## [2.0.0-dev] - 2026-10-06 (Architecture Pivot: Node.js + NestJS + PostgreSQL 16)

### Added
- **Architecture Migration Specification (CR-001):**
  - Pivot from client-side direct Firebase (Auth + Firestore) to a production-grade backend service built with Node.js 22 LTS, TypeScript (strict mode), NestJS, and PostgreSQL 16 with Prisma ORM.
  - Server-authoritative business logic: server derives pricing, GST splits (CGST/SGST vs IGST), grand totals, and round-offs using `decimal.js`.
  - Concurrency-safe gapless invoice numbering with `SELECT ... FOR UPDATE` row locking.
  - First-Expiry, First-Out (FEFO) batch allocation with expired-batch prevention.
  - Append-only `stock_ledger` table with database triggers preventing UPDATE and DELETE.
  - Transactional WhatsApp delivery using the `whatsapp_outbox` pattern and background worker communicating server-to-server with OpenWA.
  - Backend JWT authentication with argon2id hashing, rotated httpOnly refresh token cookies, and server-side Google OAuth ID token verification.
  - Comprehensive documentation overhaul across all 11 core architectural and testing specifications in `docs/`.

---

## [1.0.0] - 2026-10-04 (Working UI System & OpenWA Gateway)

### Added
- **Complete Application Suite (All 14 UI Roadmap Milestones & STITCH UI Prompts):**
  - **POS Terminal (`/apps/bucket`):** High-velocity 60/40 checkout interface, `F2` barcode focus, category chips, cart quantity steppers, live GST split, 32px Grand Total, Cash change due, UPI QR preview, `F8` held bucket tabs, and `F9` atomic checkout.
  - **Invoicing & PDF (`/apps/invoice` & `/apps/invoice/:id`):** Post-payment success dialog with 1-click WhatsApp receipt dispatch; paginated invoice list with Active/Cancelled filters and soft-cancellation modal; printable A4 GST Tax Invoice layout with HSN breakdown, tax summary, amount in words, and CANCELLED watermark stamp.
  - **Reports & Analytics Hub (`/apps/reports`):**
    - Daily Sales Report (`/apps/dailySales`) with KPI summary strip and CSV streaming export.
    - Vendor-Wise Sales Performance (`/apps/vendorWiseSale`) with units sold and gross sales value.
    - Vendor-Wise Expired Stock Audit (`/apps/vendorWiseExpiredStock`) with overdue alerts and cost loss value.
    - Generic client-side CSV streaming utility (`src/utils/exportCsv.js`).
  - **Vendor Material Returns (`/apps/returns`):** Material Return Notes workflow with outward debit notes linked to `MaterialReturns` reasons master.
  - **Product Catalog (`/apps/product`):** Catalog table with search, category filtering, shelf-life expiry tracking toggle (`IsExpDate`, `Days`), and Formik + Yup Add/Edit side drawer.
  - **Supply Chain Inward (`/apps/materialInward` & `/apps/purchaseOrder`):** 3-step inward stepper (with/without PO), auto-calculated batch expiry dates, and printable 13-digit thermal barcode labels (`200100XXXXXX`). Purchase Order generation and management.
  - **Directory Management (`/apps/vendor` & `/apps/customer`):** Vendor directory with unique `VendorCode`; Customer directory with 10-digit mobile lookup and B2B GSTIN profiles.
  - **Store Configuration & Tax Slabs (`/apps/settings`):** Store Profile (GSTIN, FSSAI, Address), GST Tax Slabs (0%, 5%, 12%, 18%, 28%) with add-slab modal, receipt printing preferences (58mm, 80mm, A4), and OpenWA gateway connection manager.
  - **User Governance & RBAC Matrix (`/apps/users`):** Staff accounts list, invite user dialog, visual module permissions matrix across Admin, Cashier, and Inventory Manager with live change detection.
  - **Executive Dashboard (`/dashboard`):** 4 KPI summary cards (Today's Revenue, Invoices Today, Active SKUs, Expiring Batches), recent invoices table, and FEFO expiring batches monitor.
- **WhatsApp Microservice Gateway (`OpenWA`):**
  - Node.js/Express service on **Port 2785** (REST API) and **Port 2886** (QR pairing dashboard).
  - Health endpoint `GET /api/v1/session/status` and `POST /api/v1/messages/send-text` with retry logic.
- **Build & Quality Assurance:**
  - Production build compiled with Vite 5.

---

## [0.6.0-beta] - 2026-10-04 (UI System Build Completed)
- Implemented Milestones 1 through 9.

---

## [0.1.0-alpha] - 2026-10-04 (Documentation & Architecture Foundation)
- Initial specifications across Core Planning, Business Logic, Technical Specs, Testing, and Project Management.

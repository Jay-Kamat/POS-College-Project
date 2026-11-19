# System Audit Report: POS & Billing System (DailyMart)

**Date:** 2026-10-20  
**Project:** POS & Billing System (DailyMart) - College Project  
**Stack:** POSUI (React 18 + Vite + MUI + Redux Toolkit + Formik/Yup), Backend (ASP.NET Core .NET 10 + Dapper + Npgsql), PostgreSQL (`pos_billing_db`), OpenWA (Node + Baileys WhatsApp microservice).  
**Auditor:** Senior Full-Stack Engineer & PostgreSQL DBA  

---

## 1. Executive Summary

A comprehensive end-to-end audit was conducted across the database schema, .NET 10 backend, React 18 frontend, and OpenWA WhatsApp microservice with focus on three primary goals:
1. **End-to-End QR Label Flow & POS Scanner Integration**: Transitioning from ad-hoc JSON QR generation to serialized `label_units` tracking, thermal sticker and A4 sheet printing without page overflows, server-calculated expiry dates, and POS barcode/camera scanning.
2. **Frontend UX & Workflow Hardening**: Decluttering the POS terminal cart, providing keyboard shortcuts, sticky footers, bucket drawer chips, unified navigation grouping, and an admin onboarding checklist.
3. **Free-Tier Production Deployment Architecture**: Configuring Supabase (PostgreSQL pooler), Render (Dockerized .NET 10 Web API), Vercel (React SPA with API rewrite proxy), and PostgreSQL-backed session persistence for Baileys on ephemeral containers.

---

## 2. Detailed Audit by Subsystem

### 2.1 Database & Migrations

| Area | Current State | Identified Problem | Solution Required |
| :--- | :--- | :--- | :--- |
| **Label Units Tracking** | Table does not exist in database. | GRN generates barcodes on-the-fly in frontend without persistent individual unit serial tracking or status lifecycle. Cannot detect duplicate scans or track sold vs in-stock packets. | Create `label_units` table (`id`, `store_id`, `product_id`, `batch_id`, `grn_id`, `code` UNIQUE, `status` InStock\|Sold\|Returned\|Void, `sold_invoice_id`, `created_at`). |
| **Baileys Auth Storage** | Auth keys saved to disk in `auth_info_baileys/`. | Ephemeral container platforms (like Render free tier) discard disk changes on restart, invalidating WhatsApp sessions and requiring QR re-scan. | Create `wa_auth_state` table (`session_name`, `key`, `value` JSONB, `updated_at`) with encryption at rest. |
| **Supabase Compatibility** | `DatabaseMigrator.cs` connects to `postgres` database and executes `CREATE DATABASE pos_billing_db`. | Supabase does not permit creating arbitrary databases via pooled connections. Auto-migration crashes on startup on managed DBs. | Add `Migrations__SkipCreateDatabase=true` configuration flag and provide manual standalone migration execution scripts. |
| **Document Sequences** | `document_sequences` created in 005 migration. | Functioning for INV, GRN, MRN, but needs verification for PO document series and label serial prefixes. | Ensure sequence allocation covers `LBL`, `PO`, `INV`, `GRN`, `MRN` under row-lock transactions. |
| **Expiry Calculation** | Expiry dates passed directly from frontend payload. | Inwarding allows dates in the past (e.g. `2026-10-09` when current date is `2026-10-20`). | Enforce server-side expiry: `Expiry = GRN Date + Product Shelf Life (days)`. Reject past expiry dates with HTTP 400. |

### 2.2 QR Label Generation & Thermal Print Layout

| Area | Current State | Identified Problem | Solution Required |
| :--- | :--- | :--- | :--- |
| **QR Code Payload** | Encodes full JSON object with product name, batch, expiry, store, and price. | The QR code is extremely dense (over 180 characters), making it hard to print at 203 dpi and slow to scan with budget 2D scanners. | Standardize to concise format: `<ProductNumber>-<BatchNo>-<Serial>` (e.g., `200100008401-B0007-001`, max 40 chars). |
| **Thermal Print Preview** | Renders 1 tiny label at top of full A4 portrait page; printing 100 labels emits 100 full pages. | Missing CSS `@page { size: <W>mm <H>mm; margin: 0 }`. Page breaks cause massive paper waste. | Implement isolated thermal printing window with exact `@page` rules for standard thermal dimensions (50x25, 50x30, 58x40, 80x50 mm). Exactly N labels = N thermal pages. |
| **Label Content Layout** | Store name truncated, huge black "Packet X of Y" badge occupies ~35% of label height. | Critical information (MRP incl. GST, Packed Date, Expiry) is cramped or clipped. | Redesign label layout: short brand header, 2-line product name, 45% QR with 2mm quiet zone, compact MRP, batch, packed/exp dates, and small "1/100" serial text. |
| **A4 Sheet Printing** | No grid alignment for standard sticky sticker sheets (e.g. 4x10 or 3x8). | Retailers using laser/inkjet printers cannot print batches of sticker sheets. | Implement Print-All A4 sheet view with customizable grid columns/rows, cut lines, and live print preview. |

### 2.3 Backend API & Validation

| Area | Current State | Identified Problem | Solution Required |
| :--- | :--- | :--- | :--- |
| **Label Validation API** | Endpoint `GET /api/labels/{code}` does not exist. | POS terminal cannot validate scanned QR label codes against inventory state. | Implement `GET /api/labels/{code}` validating format, resolving product & batch, and returning status (rejecting Sold or Void with clear 400/404 messages). |
| **GRN Unit Generation** | GRN inserts batch and moves stock, but does not generate individual `label_units`. | Labels cannot be reprinted with identical codes later. | Update `CreateMaterialInwardAsync` to insert `label_units` rows within the same atomic transaction. |
| **POS Label Checkout** | Checkout decrements stock via FEFO but does not flag `label_units` as `Sold`. | Rescanning the same label in future sales does not detect that the item was already sold. | Mark scanned label units `Sold` and record `sold_invoice_id` upon checkout. Restoring/cancelling invoice reverts status to `InStock`. |
| **Health Check Endpoint** | `/api/health` probes DB connection. | Needs to be ultra-lightweight for external 10-minute cron keep-alive pingers without triggering unnecessary locks. | Optimize `/api/health` to execute single `SELECT 1` and return JSON with DB & OpenWA status in < 15ms. |

### 2.4 POS Terminal & Frontend UX

| Area | Current State | Identified Problem | Solution Required |
| :--- | :--- | :--- | :--- |
| **POS Scan Input Focus** | Focus can be lost when clicking items or totals. | Handheld barcode scanner input is typed into wrong fields or lost. | Keep hidden/visible barcode input auto-focused. Detect rapid scanner keystrokes ending in Enter. |
| **Duplicate Scan Prevention** | Scanning the same label twice adds 2 units to the cart. | Physical unit labels are serialized and unique; duplicate scan must be prevented. | Check cart state for existing `labelUnitId` or `labelCode`; reject duplicate with warning toast and audio feedback. |
| **Cart Screen Clutter** | Large table with multiple columns causes horizontal scrolling on 1366x768 screens and tablets. | Stepper and actions take excessive room. | Streamline cart items to single compact rows with collapsible details, 44px tap targets, and sticky footer. |
| **Held Buckets UX** | Staged buckets take substantial horizontal screen space. | Crowds the terminal view during high-traffic checkout. | Convert held buckets into a compact chip bar with count badge and expandable drawer. |
| **Dashboard Onboarding** | Blank dashboard on initial setup gives no guidance to store owners. | First-time users do not know what configuration steps to complete. | Add interactive Onboarding Checklist (Store Profile, Tax Slabs, Products, Vendors, WhatsApp, First Label Print). |

### 2.5 Cloud Deployment & Free Tier Architecture

| Component | Target Platform | Free Tier Constraint | Architecture Strategy |
| :--- | :--- | :--- | :--- |
| **Database** | **Supabase** (PostgreSQL) | Max 500MB DB, paused after 1 week inactivity, pooled connections on 6543, no DB creation rights. | Direct connection (5432) for migrations; transaction pooler (6543) with `Max Auto Prepare=0;No Reset On Close=true;` for app. Periodic keep-alive ping to prevent pausing. |
| **Backend** | **Render** | Sleeps after 15 minutes of inactivity; 750 free instance hours shared across account. | Dockerized .NET 10 Web API. External 10-minute HTTP keep-alive pinger (`cron-job.org`) hitting `/api/health`. Trust proxy headers for HTTPS. |
| **Frontend** | **Vercel** | Static hosting only; cross-origin requests to Render trigger CORS preflights. | `vercel.json` with SPA routing (`/index.html`) and URL rewrite proxying `/api/*` to Render, establishing single-origin communication. |
| **WhatsApp Gateway** | **OpenWA (Node)** | Ephemeral disk on Render free tier erases `auth_info_baileys`. | Store Baileys auth tokens in PostgreSQL `wa_auth_state` table with AES encryption. Provide feature flag to disable WhatsApp cleanly with fallback `wa.me` links. |

---

## 3. Execution Roadmap

- [x] **Phase 1: Database - COMPLETE & VERIFIED**: Migration `006_label_units_and_cloud_readiness.sql` applied to `pos_billing_db` (`label_units`, `wa_auth_state`, constraints, indexes, store label config columns). Backup & restore scripts verified.
- [x] **Phase 2: Backend - COMPLETE & VERIFIED**: `LabelsController` (`GET /api/labels/{code}`, `GET /api/labels`), JWT store derivation, rate limiting, role-based security, FEFO stock & serialized unit locking during checkout, transactional cancellation, and `Migrations:SkipCreateDatabase`. 35 backend tests passed.
- [x] **Phase 3: QR Labels & POS Scan Flow - COMPLETE & VERIFIED**: `labelHelper.js` with canonical `<ProductNumber>-<BatchNo>-<Serial>` formatter & parser, isolated thermal sticker printing (`@page { size: Wmm Hmm; margin: 0; }` with 50x30, 50x25, 58x40, 80x50 mm & offset calibration), A4 multi-label sheets with cut guides, GRN PostgreSQL unit integration, reprint dockets, POS terminal duplicate scan prevention, and Web Audio API synthesizer cues. 16 frontend unit tests passed, 0 build errors.
- [x] **Phase 4: Frontend UX - COMPLETE & VERIFIED**: POS cart decluttering, sticky totals, held bucket drawer, global shortcuts (Ctrl+K), admin onboarding checklist, and responsive UI.
- [x] **Phase 5: Free-Tier Deployment Configuration - COMPLETE**: `render.yaml`, `POSUI/vercel.json`, deployment guide in `docs/DEPLOYMENT.md` section 6, secret enforcement, PostgreSQL WhatsApp session store (CR-008).
- [ ] **Phase 6: Testing & Verification**: Unit tests, integration tests, Playwright E2E tests, and live verification.

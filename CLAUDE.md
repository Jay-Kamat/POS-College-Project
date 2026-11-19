# Development Rules & Architectural Constraints: POS & Billing System

## Strict Coding Guidelines for AI & Engineers

### 1. Architectural Integrity & Stack Rules
- **Actual Stack (authoritative):** Backend is ASP.NET Core .NET 10 Web API (`Backend/`, C#, nullable enabled) using Dapper + Npgsql on PostgreSQL 16/18, BCrypt password hashing and JWT bearer auth. Frontend is React 18 + Vite + MUI (`POSUI/`). WhatsApp gateway is Node.js + Express + Baileys (`OpenWA/`). `Backend.NodeBackup/` is a legacy Express/Prisma copy and is not used; older docs mentioning NestJS, Prisma or `decimal.js` describe a superseded design (CR-001).
- **Zero Arbitrary Dependencies:** Do not install any new NuGet/npm package without first logging it in `CHANGE_REQUESTS.md` and getting approval.
- **Server is the Single Source of Truth:** Prices, taxes, line calculations, stock, invoice numbers, and permissions are determined exclusively on the server. Never trust client-submitted amounts or role flags.
- **Financial Math:** Use C# `decimal` (never `double`/`float`) for currency, GST splits and unit pricing on the server, and `NUMERIC` columns in PostgreSQL.

### 2. Database & Transaction Invariants
- **Atomic Multi-Table Operations:** Every multi-table mutation (checkout, inward, cancellation, return) MUST execute within a single PostgreSQL transaction, with `SELECT ... FOR UPDATE` on contended stock/sequence rows.
- **Schema Changes via Migrations:** Add new numbered `.sql` files under `Backend/Database/Migrations/`; never edit an applied migration.
- **Never Hard Delete:** Master records use soft-delete (`record_status = 1`).
- **Immutable Financial Records:** Finalized invoices cannot be modified or deleted, only cancelled, reversing stock allocations and label unit status.
- **Stock Integrity:** Stock is allocated FEFO from `stock_batches`; every movement is recorded in `stock_movements`.

### 3. API & Security Invariants
- **Store Scoping:** `storeId` comes only from verified JWT claims (`BaseApiController`), never from the request body.
- **Authorization:** Every controller carries `[Authorize]`, and sensitive actions carry `[Authorize(Roles = ...)]` or explicit role checks. Hiding UI routes is not a substitute.
- **No Secrets in Code:** Secrets come from configuration/environment only, with no hard-coded fallbacks. `StartupSecrets` stops startup if `Jwt:Key` or the OpenWA key is missing, or if a placeholder value is used outside Development. Development-only values live in `Backend/appsettings.Development.json`.
- **Parameterized SQL Only:** All Dapper queries use parameters; never concatenate user input into SQL.
- **Rate Limiting:** Login has a per-client policy (`LoginPolicy`) and every endpoint has a global per-user/per-IP limit (`RateLimiting:PermitPerMinute`).
- **Logging:** Use `ILogger<T>`. Do not log passwords, tokens or full mobile numbers.

### 4. Frontend Integration Disciplines (`POSUI`)
- **Zero UI Rewrites:** Keep existing `POSUI/src/_api/*Service.js` function names and signatures identical.
- **HTTP Client:** All network requests route through `POSUI/src/_api/apiClient.js` (same-origin `/api`, Bearer token injection). In production, Vercel rewrites `/api/*` to the Render backend (`POSUI/vercel.json`).

### 5. Workflow Discipline
- **One Milestone at a Time:** Build only the milestone in progress and verify it before moving on.
- **Verify Before Done:** `dotnet test Backend.Tests/Backend.Tests.csproj` and `npm test` in `POSUI` must pass.
- **Keep Logs Updated:** Update `PROGRESS.md` and `CHANGELOG.md` after every milestone.
- **No Dead Code:** Remove unused imports, variables, console logs, and stubbed placeholders before finalizing milestones.

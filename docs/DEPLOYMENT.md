# Production Deployment & Hosting Architecture: POS & Billing System

## 1. Hosting Architecture Overview
The POS & Billing System is packaged as a multi-container architecture using Docker Compose for local/on-premise store deployments, and standard container orchestration (e.g., Docker Swarm, ECS, or Kubernetes) for cloud deployments.

```mermaid
graph TD
    subgraph OnPremise_Or_Cloud [Containerized Application Stack]
        Nginx[Nginx Reverse Proxy / Static Host\nPOSUI Port 3000]
        BackendAPI[NestJS Backend API\nNode 22 LTS - Port 4000]
        OpenWAGateway[OpenWA WhatsApp Microservice\nNestJS - Port 2785 / 2886]
        PostgresDB[(PostgreSQL 16 Database\nPort 5432)]
    end

    subgraph Volumes [Persistent Storage Volumes]
        PGData[(pg_data Volume)]
        WASession[(openwa_session Volume)]
    end

    Nginx -->|Internal Network| BackendAPI
    BackendAPI -->|Prisma Connection Pool| PostgresDB
    BackendAPI -->|Server-to-Server REST| OpenWAGateway
    PostgresDB --- PGData
    OpenWAGateway --- WASession
```

---

## 2. Docker Compose Topology (`docker-compose.yml`)

The production/local stack defines four coordinated services:

### 2.1 Services Definition
1. **`postgres`:**
   - Image: `postgres:16-alpine`
   - Volume: `pg_data:/var/lib/postgresql/data`
   - Extensions: Preloaded with `pg_trgm`, `citext`, `pgcrypto`.
   - Healthcheck: `pg_isready -U postgres -d pos_billing_db`
2. **`backend`:**
   - Build: Multi-stage Dockerfile based on `node:22-alpine`.
   - Release Entrypoint: Runs `prisma migrate deploy` prior to launching `node dist/main.js`.
   - Depends On: `postgres` (condition: `service_healthy`).
   - Ports: Exposes `4000:4000`.
3. **`openwa`:**
   - Build: `OpenWA/` Dockerfile with Chromium dependencies.
   - Volume: `openwa_session:/app/auth_info_baileys` (CRITICAL: WhatsApp session tokens must persist across container restarts).
   - Ports: Exposes `2785:2785` (API) and `2886:2886` (Pairing UI).
4. **`posui`:**
   - Production multi-stage build: Vite production build (`dist/`) copied to an `nginx:alpine` container.
   - Ports: Exposes `3000:80`.

---

## 3. Database Migration Deployment Pipeline

### 3.1 Zero-Downtime Migration Policy
- **Additive First:** Schema changes in production must be backwards-compatible (e.g., add new nullable column first, deploy updated backend code, then apply NOT NULL constraint if necessary).
- **Never Edit Applied Migrations:** Existing migration files in `prisma/migrations` are strictly immutable once committed.
- **Automated Deployment:** CI/CD runners or release containers execute:
  ```bash
  npx prisma migrate deploy
  ```
  If any migration fails, the deployment aborts immediately, leaving the database in a predictable state.

### 3.2 Down-Path and Emergency Rollback
Every migration includes documented rollback SQL in `docs/DATABASE_SCHEMA.md`. In the event of an emergency release rollback:
1. Revert the application container image to the prior stable release tag.
2. Execute the corresponding down-path SQL script using a database administration console or release script.

---

## 4. Multi-Environment Staging Strategy

| Environment | Database Target | Backend API Host | WhatsApp Integration |
| :--- | :--- | :--- | :--- |
| **Development** | Local Docker Postgres (`:5432`) | `http://localhost:4000` | Local OpenWA with dummy SIM |
| **Staging** | Managed PostgreSQL (Stage RDS / Cloud SQL) | `https://api-stage.dailymart.in` | Dedicated Staging OpenWA gateway |
| **Production** | Managed PostgreSQL 16 (Multi-AZ, Daily PITR) | `https://api.dailymart.in` | Dedicated On-Premise Store Gateway |

---

## 5. Automated CI/CD Pipeline (GitHub Actions)
The automated workflow (`.github/workflows/ci.yml`) runs on every pull request to `main`:
1. **Lint & Formatting:** `npm run lint` across `backend` and `POSUI`.
2. **Typecheck:** `tsc --noEmit` in strict mode with 0 errors.
3. **Container Service Boot:** Starts a real `postgres:16` test container in GitHub Actions.
4. **Database Migration & Seed:** Executes `prisma migrate deploy` and `npm run seed`.
5. **Automated Test Suite:**
   - Unit tests (financial math with `decimal.js`).
   - Integration tests (Supertest against real database).
   - Concurrency tests (parallel invoice creation, FEFO last-unit race condition, idempotency retry).
6. **Frontend Build Check:** Validates `npm run build` in `POSUI` with zero warnings.
7. **Security Audit:** `npm audit --audit-level=high`.

---

## 6. Free-Tier Cloud Deployment (Supabase + Render + Vercel)

### 6.1 Prerequisites
- Commit `OpenWA/package.json` and `OpenWA/package-lock.json` (they include the `pg` driver, CR-008), because the OpenWA Docker build uses `npm ci`.

### 6.2 Database (Supabase)
1. Create a Supabase project and copy two connection strings: the **direct** one (port 5432) and the **transaction pooler** one (port 6543).
2. Run the migrations once against the direct connection: `psql "<direct uri>" -f Backend/Database/schema_full.sql`, or let the backend apply them on first boot (`Migrations__AutoMigrate=true`, `Migrations__SkipCreateDatabase=true`).

### 6.3 Backend + OpenWA (Render)
1. In Render choose **New > Blueprint** and point it at this repository. `render.yaml` creates `dailymart-pos-api` and `dailymart-openwa`.
2. Fill the `sync: false` values when prompted:
   - `ConnectionStrings__DefaultConnection`: the Supabase **shared pooler** (IPv4; Render cannot reach Supabase's IPv6-only addresses) in transaction mode, port 6543, Npgsql format: `Host=aws-1-<region>.pooler.supabase.com;Port=6543;Database=postgres;Username=postgres.<ref>;Password=<pw>;SSL Mode=Require;Max Auto Prepare=0;No Reset On Close=true;Maximum Pool Size=10`.
   - `SEED_ADMIN_PASSWORD` (plus `SEED_MANAGER_/CASHIER_/INVENTORY_PASSWORD` if you want those logins): migration 005 gives every demo account the same password hash, which is public in this repo. In Production, startup replaces it with these passwords, and disables any seeded login you leave blank.
   - `OpenWA__Url`: `https://dailymart-openwa.onrender.com/api/v1` (use your service's actual URL).
   - `Cors__AllowedOrigins__0`: your Vercel URL.
   - `DATABASE_URL` (OpenWA): the shared pooler session URI on port 5432, `postgresql://postgres.<ref>:<pw>@aws-1-<region>.pooler.supabase.com:5432/postgres`. Leave out `?sslmode=...`: TLS is enabled in code, and that parameter makes `pg` reject Supabase's certificate chain.
3. `Jwt__Key` and `OPENWA_API_KEY` are generated by Render. The backend reads the OpenWA key from the OpenWA service, so the two always match.
4. Free web services sleep after 15 minutes idle. Add an external pinger (for example cron-job.org every 10 minutes) on `/api/health` for the API and `/health` for OpenWA. A sleeping OpenWA disconnects from WhatsApp, but it reconnects from the PostgreSQL session without a new QR scan.
5. Pairing: the OpenWA dashboard is localhost-only. Pair from the POS **Settings > WhatsApp** screen, which goes through the backend using the API key.

### 6.4 Frontend (Vercel)
1. Import the repository and set **Root Directory** to `POSUI`. `POSUI/vercel.json` sets the build and SPA routing.
2. If your Render API URL differs from `https://dailymart-pos-api.onrender.com`, edit the `/api/:path*` rewrite in `POSUI/vercel.json`. Leave `VITE_API_URL` unset so the browser calls `/api` on the same origin and needs no CORS.

### 6.5 Required Secrets Summary
| Variable | Service | Rule |
| :--- | :--- | :--- |
| `Jwt__Key` | Backend | At least 32 random characters; placeholder or public values are rejected outside Development |
| `OpenWA__ApiKey` / `OPENWA_API_KEY` | Backend / OpenWA | Required while WhatsApp is enabled (`OpenWA__Enabled=true`); must be identical on both |
| `JWT_SECRET`, `OPENWA_API_KEY` | docker-compose `.env` | `docker compose up` refuses to start without them |


-- =============================================================================
-- Migration: 007_production_fixes_and_seed_consistency.sql
-- Description: Ensures WhatsApp outbox indexes, store label columns,
--              label_units 'Reserved' status constraint, Store Manager
--              permissions matrix column, and consistent user store_id.
-- Target Database: PostgreSQL (pos_billing_db)
-- =============================================================================

-- 1. Ensure Store Label Printing Columns Exist
ALTER TABLE stores ADD COLUMN IF NOT EXISTS label_size VARCHAR(32) DEFAULT '50x30';
ALTER TABLE stores ADD COLUMN IF NOT EXISTS label_brand_name VARCHAR(128) DEFAULT 'DailyMart';
ALTER TABLE stores ADD COLUMN IF NOT EXISTS label_printer_offset_x NUMERIC(6, 2) DEFAULT 0.0;
ALTER TABLE stores ADD COLUMN IF NOT EXISTS label_printer_offset_y NUMERIC(6, 2) DEFAULT 0.0;

-- 2. Ensure label_units allows 'Reserved' status used during POS bucket holds
ALTER TABLE label_units DROP CONSTRAINT IF EXISTS label_units_status_check;
ALTER TABLE label_units
    ADD CONSTRAINT label_units_status_check
    CHECK (status IN ('InStock', 'Reserved', 'Sold', 'Returned', 'Void'));

-- 3. WhatsApp Outbox Index on Canonical Columns
CREATE INDEX IF NOT EXISTS idx_whatsapp_outbox_status_attempts
    ON whatsapp_outbox (status, attempts, created_at);

-- 4. Add Store Manager Permission Column & Populate Defaults
ALTER TABLE permissions_matrix
    ADD COLUMN IF NOT EXISTS manager_perm JSONB NOT NULL DEFAULT '{"view": true, "create": true, "edit": true, "delete": false, "export": true}'::jsonb;

UPDATE permissions_matrix
SET manager_perm = CASE module
    WHEN 'Settings & Tax Slabs' THEN '{"view": true, "create": false, "edit": true, "delete": false, "export": true}'::jsonb
    WHEN 'User Management & Roles' THEN '{"view": true, "create": false, "edit": false, "delete": false, "export": false}'::jsonb
    ELSE '{"view": true, "create": true, "edit": true, "delete": false, "export": true}'::jsonb
END;

-- 5. Reconcile User Store IDs & Ensure Default Store Manager Row Exists
UPDATE users u
SET store_id = COALESCE(
    (SELECT s.id FROM stores s WHERE LOWER(s.name) = LOWER(u.store) LIMIT 1),
    'store_mum_01'
)
WHERE u.store_id IS NULL OR BTRIM(u.store_id) = '';

INSERT INTO users (id, name, email, role, store, store_id, status, last_login)
VALUES (
    'user_04',
    'Rohan Deshmukh',
    'manager.mumbai@dailymart.in',
    'Store Manager',
    'DailyMart Express (Mumbai)',
    'store_mum_01',
    'Active',
    'Never'
)
ON CONFLICT (email) DO NOTHING;

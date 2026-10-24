-- =============================================================
-- Migration 006: Serialized Label Units, WhatsApp DB Auth & Cloud Readiness
-- =============================================================

-- 1. Serialized Label Units Table
CREATE TABLE IF NOT EXISTS label_units (
  id VARCHAR(64) PRIMARY KEY,
  store_id VARCHAR(64) NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  product_id VARCHAR(64) NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  batch_id VARCHAR(64) REFERENCES stock_batches(id) ON DELETE SET NULL,
  grn_id VARCHAR(64) REFERENCES material_inward(id) ON DELETE SET NULL,
  code VARCHAR(64) NOT NULL UNIQUE,
  status VARCHAR(32) NOT NULL DEFAULT 'InStock' CHECK (status IN ('InStock', 'Sold', 'Returned', 'Void')),
  sold_invoice_id VARCHAR(64) REFERENCES invoices(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_label_units_code ON label_units (code);
CREATE INDEX IF NOT EXISTS idx_label_units_store_status ON label_units (store_id, status);
CREATE INDEX IF NOT EXISTS idx_label_units_prod_batch ON label_units (product_id, batch_id);
CREATE INDEX IF NOT EXISTS idx_label_units_grn ON label_units (grn_id);

-- 2. Store Level Label Customization Configuration
ALTER TABLE stores ADD COLUMN IF NOT EXISTS label_size VARCHAR(32) DEFAULT '50x30';
ALTER TABLE stores ADD COLUMN IF NOT EXISTS label_brand_name VARCHAR(64) DEFAULT 'DailyMart';
ALTER TABLE stores ADD COLUMN IF NOT EXISTS label_printer_offset_x INT DEFAULT 0;
ALTER TABLE stores ADD COLUMN IF NOT EXISTS label_printer_offset_y INT DEFAULT 0;

-- 3. PostgreSQL-Backed WhatsApp Auth State (Ephemeral Host Resilience)
CREATE TABLE IF NOT EXISTS wa_auth_state (
  session_name VARCHAR(64) NOT NULL,
  key VARCHAR(255) NOT NULL,
  value JSONB NOT NULL,
  updated_at TIMESTAMPTZ DEFAULT NOW(),
  PRIMARY KEY (session_name, key)
);

CREATE INDEX IF NOT EXISTS idx_wa_auth_session ON wa_auth_state (session_name);

-- 4. Constraint Hardening
DO $$
BEGIN
  -- Products constraints
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_products_stock_positive') THEN
    ALTER TABLE products ADD CONSTRAINT chk_products_stock_positive CHECK (stock_quantity >= 0);
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_products_cost_positive') THEN
    ALTER TABLE products ADD CONSTRAINT chk_products_cost_positive CHECK (cost >= 0);
  END IF;

  -- Invoices constraints
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_invoices_amount_positive') THEN
    ALTER TABLE invoices ADD CONSTRAINT chk_invoices_amount_positive CHECK (amount >= 0);
  END IF;

  -- Stock Batches constraints
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_batches_qty_received_positive') THEN
    ALTER TABLE stock_batches ADD CONSTRAINT chk_batches_qty_received_positive CHECK (qty_received >= 0);
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_batches_qty_remaining_positive') THEN
    ALTER TABLE stock_batches ADD CONSTRAINT chk_batches_qty_remaining_positive CHECK (qty_remaining >= 0);
  END IF;
END $$;

-- 5. Seed Initial Serialized Labels for Existing In-Stock Batches (Demo Data Preservation)
DO $$
DECLARE
  batch_rec RECORD;
  i INT;
  prod_number VARCHAR(64);
  lbl_code VARCHAR(64);
  lbl_id VARCHAR(64);
BEGIN
  FOR batch_rec IN 
    SELECT b.id as batch_id, b.product_id, b.store_id, b.batch_no, b.qty_remaining, p.product_number
    FROM stock_batches b
    JOIN products p ON p.id = b.product_id
    WHERE b.qty_remaining > 0
  LOOP
    prod_number := COALESCE(batch_rec.product_number, 'PRD');
    -- Generate up to min(qty_remaining, 10) sample units for existing demo batches
    FOR i IN 1..LEAST(CAST(batch_rec.qty_remaining AS INT), 10) LOOP
      lbl_code := prod_number || '-' || batch_rec.batch_no || '-' || LPAD(i::text, 3, '0');
      lbl_id := 'lbl_' || MD5(lbl_code);

      INSERT INTO label_units (id, store_id, product_id, batch_id, grn_id, code, status, created_at)
      VALUES (lbl_id, batch_rec.store_id, batch_rec.product_id, batch_rec.batch_id, NULL, lbl_code, 'InStock', NOW())
      ON CONFLICT (code) DO NOTHING;
    END LOOP;
  END LOOP;
END $$;

-- =============================================================================
-- Migration: 009_optional_batch_expiry.sql
-- Description: Batches of products that do not track expiry (is_exp_date = false)
--              carry no expiry date. Older inwards stamped them with a default
--              date (90 or 180 days), which made them show up as "expiring".
-- Target Database: PostgreSQL (pos_billing_db)
-- =============================================================================

ALTER TABLE stock_batches ALTER COLUMN expiry_date DROP NOT NULL;

UPDATE stock_batches sb
SET expiry_date = NULL
FROM products p
WHERE sb.product_id = p.id
  AND COALESCE(p.is_exp_date, false) = false
  AND sb.expiry_date IS NOT NULL;

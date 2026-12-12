-- =============================================================================
-- Migration: 008_stock_holds_ledger.sql
-- Description: Adds a server-side record of stock held by open POS carts and
--              held buckets, so releases and pre-deducted checkouts can be
--              checked against what was actually taken off the shelf.
--              Additive only: creates one table and fills it from the carts
--              currently on hold. No existing rows are changed or deleted.
-- Target Database: PostgreSQL (pos_billing_db)
-- =============================================================================

CREATE TABLE IF NOT EXISTS stock_holds (
  store_id VARCHAR(64) NOT NULL,
  product_id VARCHAR(64) NOT NULL,
  held_qty NUMERIC(14, 3) NOT NULL DEFAULT 0 CHECK (held_qty >= 0),
  updated_at TIMESTAMPTZ DEFAULT NOW(),
  PRIMARY KEY (store_id, product_id)
);

-- Fill holds from buckets that are on hold right now (their stock was already
-- taken off when the items were added to the cart).
INSERT INTO stock_holds (store_id, product_id, held_qty, updated_at)
SELECT b_store, prod_id, SUM(qty), NOW()
FROM (
  SELECT
    COALESCE(b.store_id, 'store_mum_01') AS b_store,
    (
      SELECT p.id
      FROM products p
      WHERE p.record_status = 0
        AND (p.store_id = COALESCE(b.store_id, 'store_mum_01') OR p.store_id IS NULL)
        AND (
          p.id = COALESCE(it->>'id', it->>'productId')
          OR p.product_number = COALESCE(it->>'id', it->>'productId')
          OR p.product_number = COALESCE(it->>'productNumber', it->>'barcode')
        )
      ORDER BY (p.store_id IS NULL), p.id
      LIMIT 1
    ) AS prod_id,
    CASE
      WHEN (it->>'quantity') ~ '^[0-9]+(\.[0-9]+)?$' THEN (it->>'quantity')::numeric
      ELSE 1
    END AS qty
  FROM staged_buckets b
  CROSS JOIN LATERAL jsonb_array_elements(
    CASE
      WHEN jsonb_typeof(b.cart_data) = 'array' THEN b.cart_data
      WHEN jsonb_typeof(b.cart_data->'items') = 'array' THEN b.cart_data->'items'
      ELSE '[]'::jsonb
    END
  ) AS it
  WHERE b.record_status = 0
) held
WHERE prod_id IS NOT NULL AND qty > 0
GROUP BY b_store, prod_id
ON CONFLICT (store_id, product_id) DO NOTHING;

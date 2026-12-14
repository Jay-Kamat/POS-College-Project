-- =============================================================================
-- Migration: 010_store_document_numbers.sql
-- Description: Document numbers (PO / MRN / invoice) are unique per store, not
--              globally. Each store has its own sequence, so a second store's
--              first PO used to collide with the first store's.
-- Target Database: PostgreSQL (pos_billing_db)
-- =============================================================================

ALTER TABLE purchase_orders DROP CONSTRAINT IF EXISTS purchase_orders_document_number_key;
ALTER TABLE material_returns DROP CONSTRAINT IF EXISTS material_returns_document_number_key;
ALTER TABLE invoices DROP CONSTRAINT IF EXISTS invoices_document_number_key;

CREATE UNIQUE INDEX IF NOT EXISTS ux_purchase_orders_store_docnum ON purchase_orders (store_id, document_number);
CREATE UNIQUE INDEX IF NOT EXISTS ux_material_returns_store_docnum ON material_returns (store_id, document_number);
CREATE UNIQUE INDEX IF NOT EXISTS ux_invoices_store_docnum ON invoices (store_id, document_number);

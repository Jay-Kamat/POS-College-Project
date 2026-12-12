-- =============================================================================
-- POS & Billing System - Full PostgreSQL Database Setup
-- Database: pos_billing_db
-- Run with: psql -U postgres -d pos_billing_db -f schema_full.sql
-- =============================================================================

-- Enable pgcrypto if needed for UUIDs
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- -------------------------------------------------------------
-- 1. Table Definitions
-- -------------------------------------------------------------

CREATE TABLE IF NOT EXISTS stores (
  id VARCHAR(64) PRIMARY KEY,
  name VARCHAR(255) NOT NULL,
  long_name VARCHAR(255),
  address TEXT NOT NULL,
  mobile_number VARCHAR(32) NOT NULL,
  phone_number VARCHAR(32),
  email VARCHAR(255) NOT NULL,
  food_license_number VARCHAR(64),
  gst_number VARCHAR(32),
  country VARCHAR(64) DEFAULT 'India',
  state VARCHAR(64) NOT NULL,
  invoice_prefix VARCHAR(16) DEFAULT 'INV',
  receipt_footer_text TEXT,
  paper_size VARCHAR(16) DEFAULT '80mm',
  label_size VARCHAR(32) DEFAULT '50x30',
  label_brand_name VARCHAR(128) DEFAULT 'DailyMart',
  label_printer_offset_x NUMERIC(6, 2) DEFAULT 0.0,
  label_printer_offset_y NUMERIC(6, 2) DEFAULT 0.0,
  enable_whatsapp_receipt BOOLEAN DEFAULT true,
  record_status INT DEFAULT 0,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW(),
  created_id VARCHAR(64),
  updated_id VARCHAR(64)
);

CREATE TABLE IF NOT EXISTS categories (
  id VARCHAR(64) PRIMARY KEY,
  name VARCHAR(255) NOT NULL,
  record_status INT DEFAULT 0,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS tax_rates (
  id VARCHAR(64) PRIMARY KEY,
  name VARCHAR(255) NOT NULL,
  igst NUMERIC(5, 2) NOT NULL DEFAULT 0.0,
  cgst NUMERIC(5, 2) NOT NULL DEFAULT 0.0,
  sgst NUMERIC(5, 2) NOT NULL DEFAULT 0.0,
  record_status INT DEFAULT 0,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS products (
  id VARCHAR(64) PRIMARY KEY,
  product_number VARCHAR(64) NOT NULL,
  name VARCHAR(255) NOT NULL,
  cost NUMERIC(12, 2) NOT NULL,
  ingredients TEXT,
  notes TEXT,
  is_exp_date BOOLEAN DEFAULT false,
  days INT,
  category_id VARCHAR(64) REFERENCES categories(id) ON DELETE SET NULL,
  tax_rate_id VARCHAR(64) REFERENCES tax_rates(id) ON DELETE SET NULL,
  tax_percent NUMERIC(5, 2) DEFAULT 5.0,
  unit VARCHAR(32) DEFAULT 'PCS',
  stock_quantity NUMERIC(14, 3) DEFAULT 0.0,
  store_id VARCHAR(64) DEFAULT 'store_mum_01',
  store_name VARCHAR(255) DEFAULT 'DailyMart Express (Mumbai)',
  record_status INT DEFAULT 0,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW(),
  created_id VARCHAR(64),
  updated_id VARCHAR(64)
);

-- Compound Unique Index: product_number is unique per store outlet
CREATE UNIQUE INDEX IF NOT EXISTS idx_products_barcode_store ON products (product_number, store_id);
CREATE INDEX IF NOT EXISTS idx_products_store ON products (store_id);
CREATE INDEX IF NOT EXISTS idx_products_category ON products (category_id);

CREATE TABLE IF NOT EXISTS customers (
  id VARCHAR(64) PRIMARY KEY,
  name VARCHAR(255) NOT NULL,
  mobile_number VARCHAR(32) NOT NULL,
  gst_number VARCHAR(32),
  state VARCHAR(64) DEFAULT 'Maharashtra',
  country VARCHAR(64) DEFAULT 'India',
  total_visits INT DEFAULT 1,
  total_spend NUMERIC(12, 2) DEFAULT 0.0,
  record_status INT DEFAULT 0,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_customers_mobile ON customers(mobile_number);

CREATE TABLE IF NOT EXISTS vendors (
  id VARCHAR(64) PRIMARY KEY,
  vendor_code VARCHAR(64) UNIQUE NOT NULL,
  name VARCHAR(255) NOT NULL,
  address TEXT,
  city VARCHAR(128),
  pin VARCHAR(16),
  email VARCHAR(255),
  mobile_number VARCHAR(32),
  note TEXT,
  record_status INT DEFAULT 0,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS purchase_orders (
  id VARCHAR(64) PRIMARY KEY,
  document_number VARCHAR(64) UNIQUE NOT NULL,
  vendor_id VARCHAR(64) REFERENCES vendors(id) ON DELETE SET NULL,
  vendor_name VARCHAR(255) NOT NULL,
  store_id VARCHAR(64) REFERENCES stores(id) ON DELETE SET NULL,
  date TIMESTAMPTZ DEFAULT NOW(),
  status VARCHAR(64) DEFAULT 'Sent',
  total_amount NUMERIC(12, 2) DEFAULT 0.0,
  items JSONB DEFAULT '[]'::jsonb,
  record_status INT DEFAULT 0,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_purchase_orders_store ON purchase_orders(store_id);

CREATE TABLE IF NOT EXISTS material_inward (
  id VARCHAR(64) PRIMARY KEY,
  purchase_order_id VARCHAR(64),
  vendor_id VARCHAR(64) REFERENCES vendors(id) ON DELETE SET NULL,
  vendor_name VARCHAR(255) NOT NULL,
  store_id VARCHAR(64) DEFAULT 'store_mum_01',
  store_name VARCHAR(255) DEFAULT 'DailyMart Express (Mumbai)',
  date TIMESTAMPTZ DEFAULT NOW(),
  is_po_available BOOLEAN DEFAULT true,
  items JSONB DEFAULT '[]'::jsonb,
  record_status INT DEFAULT 0,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_material_inward_store ON material_inward(store_id);

CREATE TABLE IF NOT EXISTS return_reasons (
  id VARCHAR(64) PRIMARY KEY,
  name VARCHAR(255) NOT NULL
);

CREATE TABLE IF NOT EXISTS material_returns (
  id VARCHAR(64) PRIMARY KEY,
  document_number VARCHAR(64) UNIQUE NOT NULL,
  date TIMESTAMPTZ DEFAULT NOW(),
  vendor_id VARCHAR(64) REFERENCES vendors(id) ON DELETE SET NULL,
  vendor_name VARCHAR(255) NOT NULL,
  store_id VARCHAR(64) REFERENCES stores(id) ON DELETE SET NULL,
  material_return_id VARCHAR(64) REFERENCES return_reasons(id) ON DELETE SET NULL,
  return_reason VARCHAR(255),
  total_return_amount NUMERIC(12, 2) DEFAULT 0.0,
  status VARCHAR(64) DEFAULT 'Credit Note Pending',
  items JSONB DEFAULT '[]'::jsonb,
  record_status INT DEFAULT 0,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_material_returns_store ON material_returns(store_id);

CREATE TABLE IF NOT EXISTS staged_buckets (
  id VARCHAR(64) PRIMARY KEY,
  bucket_number VARCHAR(64) NOT NULL,
  customer_name VARCHAR(255),
  items_count INT DEFAULT 0,
  total NUMERIC(12, 2) DEFAULT 0.0,
  cart_data JSONB NOT NULL,
  timestamp VARCHAR(32),
  store_id VARCHAR(64) DEFAULT 'store_mum_01',
  store_name VARCHAR(255) DEFAULT 'DailyMart Express (Mumbai)',
  record_status INT DEFAULT 0,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_staged_buckets_store ON staged_buckets(store_id);

-- Stock taken off the shelf by open carts and held buckets (see migration 008)
CREATE TABLE IF NOT EXISTS stock_holds (
  store_id VARCHAR(64) NOT NULL,
  product_id VARCHAR(64) NOT NULL,
  held_qty NUMERIC(14, 3) NOT NULL DEFAULT 0 CHECK (held_qty >= 0),
  updated_at TIMESTAMPTZ DEFAULT NOW(),
  PRIMARY KEY (store_id, product_id)
);

CREATE TABLE IF NOT EXISTS invoices (
  id VARCHAR(64) PRIMARY KEY,
  document_number VARCHAR(64) UNIQUE NOT NULL,
  date TIMESTAMPTZ DEFAULT NOW(),
  customer_id VARCHAR(64),
  customer_name VARCHAR(255),
  mobile_number VARCHAR(32),
  store_id VARCHAR(64) DEFAULT 'store_mum_01',
  store_name VARCHAR(255) DEFAULT 'DailyMart Express (Mumbai)',
  subtotal NUMERIC(12, 2) NOT NULL,
  cgst NUMERIC(12, 2) DEFAULT 0.0,
  sgst NUMERIC(12, 2) DEFAULT 0.0,
  igst NUMERIC(12, 2) DEFAULT 0.0,
  round_off NUMERIC(8, 2) DEFAULT 0.0,
  amount NUMERIC(12, 2) NOT NULL,
  mode_of_payment INT DEFAULT 0, -- 0 = Cash, 1 = UPI
  is_payment_received BOOLEAN DEFAULT true,
  is_share_receipt_through_sms BOOLEAN DEFAULT false,
  cancellation_reason TEXT,
  items JSONB DEFAULT '[]'::jsonb,
  record_status INT DEFAULT 0,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW(),
  created_id VARCHAR(64),
  updated_id VARCHAR(64)
);

CREATE INDEX IF NOT EXISTS idx_invoices_date ON invoices(date DESC);
CREATE INDEX IF NOT EXISTS idx_invoices_docnum ON invoices(document_number);
CREATE INDEX IF NOT EXISTS idx_invoices_store ON invoices(store_id);

CREATE TABLE IF NOT EXISTS users (
  id VARCHAR(64) PRIMARY KEY,
  name VARCHAR(255) NOT NULL,
  email VARCHAR(255) UNIQUE NOT NULL,
  role VARCHAR(64) NOT NULL,
  store VARCHAR(255),
  store_id VARCHAR(64) REFERENCES stores(id) ON DELETE SET NULL,
  status VARCHAR(32) DEFAULT 'Active',
  last_login VARCHAR(64),
  password_hash VARCHAR(255),
  failed_attempts INT DEFAULT 0,
  locked_until TIMESTAMPTZ,
  record_status INT DEFAULT 0,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS refresh_tokens (
  id VARCHAR(64) PRIMARY KEY,
  user_id VARCHAR(64) NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash VARCHAR(255) NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  created_by_ip VARCHAR(64)
);

CREATE TABLE IF NOT EXISTS document_sequences (
  store_id VARCHAR(64) NOT NULL,
  doc_type VARCHAR(16) NOT NULL,
  financial_year VARCHAR(16) NOT NULL,
  last_number INT NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ DEFAULT NOW(),
  PRIMARY KEY (store_id, doc_type, financial_year)
);

CREATE TABLE IF NOT EXISTS stock_batches (
  id VARCHAR(64) PRIMARY KEY,
  product_id VARCHAR(64) NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  store_id VARCHAR(64) NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  grn_id VARCHAR(64) REFERENCES material_inward(id) ON DELETE SET NULL,
  batch_no VARCHAR(64) NOT NULL,
  expiry_date DATE NOT NULL,
  qty_received NUMERIC(14, 3) NOT NULL CHECK (qty_received >= 0),
  qty_remaining NUMERIC(14, 3) NOT NULL CHECK (qty_remaining >= 0),
  cost_price NUMERIC(14, 2) NOT NULL DEFAULT 0.00,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS label_units (
  id VARCHAR(64) PRIMARY KEY,
  store_id VARCHAR(64) NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  product_id VARCHAR(64) NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  batch_id VARCHAR(64) REFERENCES stock_batches(id) ON DELETE SET NULL,
  grn_id VARCHAR(64) REFERENCES material_inward(id) ON DELETE SET NULL,
  code VARCHAR(64) NOT NULL UNIQUE,
  status VARCHAR(32) NOT NULL DEFAULT 'InStock' CHECK (status IN ('InStock', 'Reserved', 'Sold', 'Returned', 'Void')),
  sold_invoice_id VARCHAR(64) REFERENCES invoices(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_label_units_code ON label_units (code);
CREATE INDEX IF NOT EXISTS idx_label_units_store_status ON label_units (store_id, status);

CREATE TABLE IF NOT EXISTS stock_movements (
  id VARCHAR(64) PRIMARY KEY,
  product_id VARCHAR(64) NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  store_id VARCHAR(64) NOT NULL REFERENCES stores(id) ON DELETE CASCADE,
  batch_id VARCHAR(64) REFERENCES stock_batches(id) ON DELETE SET NULL,
  movement_type VARCHAR(32) NOT NULL,
  qty_delta NUMERIC(14, 3) NOT NULL,
  qty_after NUMERIC(14, 3) NOT NULL,
  reference_doc VARCHAR(64),
  created_by VARCHAR(64),
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS audit_log (
  id VARCHAR(64) PRIMARY KEY,
  store_id VARCHAR(64),
  user_id VARCHAR(64),
  action VARCHAR(64) NOT NULL,
  target_entity VARCHAR(64) NOT NULL,
  target_id VARCHAR(64),
  old_values JSONB,
  new_values JSONB,
  reason TEXT,
  ip_address VARCHAR(64),
  created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS whatsapp_outbox (
  id VARCHAR(64) PRIMARY KEY,
  store_id VARCHAR(64),
  recipient_mobile VARCHAR(32) NOT NULL,
  invoice_id VARCHAR(64),
  message_text TEXT NOT NULL,
  status VARCHAR(32) DEFAULT 'PENDING',
  attempts INT DEFAULT 0,
  last_error TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  sent_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS wa_auth_state (
  session_name VARCHAR(64) NOT NULL,
  key VARCHAR(255) NOT NULL,
  value JSONB NOT NULL,
  updated_at TIMESTAMPTZ DEFAULT NOW(),
  PRIMARY KEY (session_name, key)
);

CREATE TABLE IF NOT EXISTS permissions_matrix (
  id SERIAL PRIMARY KEY,
  module VARCHAR(128) NOT NULL,
  admin_perm JSONB NOT NULL,
  manager_perm JSONB NOT NULL DEFAULT '{"view": true, "create": true, "edit": true, "delete": false, "export": true}'::jsonb,
  cashier_perm JSONB NOT NULL,
  inventory_perm JSONB NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_permissions_matrix_module ON permissions_matrix(module);

-- Migration Tracking Table
CREATE TABLE IF NOT EXISTS __migrations_history (
  id SERIAL PRIMARY KEY,
  migration_name VARCHAR(255) NOT NULL UNIQUE,
  applied_at TIMESTAMPTZ DEFAULT NOW()
);

-- -------------------------------------------------------------
-- 2. Seed Initial Master Data
-- -------------------------------------------------------------

-- Multi-Store Outlets
INSERT INTO stores (id, name, long_name, address, mobile_number, phone_number, email, food_license_number, gst_number, state, invoice_prefix) VALUES
('store_mum_01', 'DailyMart Express (Mumbai)', 'DailyMart Retail Private Limited', 'Plot 12, Commercial Hub, MG Road, Mumbai', '+91 98765 43210', '022-28765432', 'mumbai01@dailymart.in', '11522001000123', '27AABCU9603R1ZM', 'Maharashtra', 'MUM'),
('store_pune_02', 'DailyMart Supercenter (Pune)', 'DailyMart Retail Pune Pvt Ltd', 'Shop 4-8, Phoenix Mall, Viman Nagar, Pune', '+91 98230 11223', '020-66778899', 'pune.viman@dailymart.in', '11522001000456', '27AABCU9603R1ZM', 'Maharashtra', 'PUN'),
('store_blr_03', 'DailyMart Hypermarket (Bengaluru)', 'DailyMart South India Retail Ltd', 'Tower B, Outer Ring Road, Bellandur, Bengaluru', '+91 98450 33445', '080-44556677', 'blr.bellandur@dailymart.in', '11522001000789', '29AABCU9603R1ZL', 'Karnataka', 'BLR')
ON CONFLICT (id) DO UPDATE SET
  name = EXCLUDED.name,
  invoice_prefix = EXCLUDED.invoice_prefix,
  state = EXCLUDED.state;

INSERT INTO categories (id, name) VALUES
('cat_all', 'All Items'),
('cat_dairy', 'Dairy'),
('cat_bakery', 'Bakery'),
('cat_bev', 'Beverages'),
('cat_staples', 'Staples'),
('cat_snacks', 'Snacks')
ON CONFLICT (id) DO NOTHING;

INSERT INTO tax_rates (id, name, igst, cgst, sgst) VALUES
('tax_0', 'GST 0% (Exempt)', 0.0, 0.0, 0.0),
('tax_5', 'GST 5% Standard', 5.0, 2.5, 2.5),
('tax_12', 'GST 12% Standard', 12.0, 6.0, 6.0),
('tax_18', 'GST 18% Standard', 18.0, 9.0, 9.0),
('tax_28', 'GST 28% Luxury', 28.0, 14.0, 14.0)
ON CONFLICT (id) DO NOTHING;

-- Mumbai Store Catalog (store_mum_01)
INSERT INTO products (id, product_number, name, cost, ingredients, notes, is_exp_date, days, category_id, tax_rate_id, tax_percent, unit, stock_quantity, store_id, store_name) VALUES
('prd_01', '200100101001', 'Cow Milk 500ml', 30.00, 'Pasteurized Cow Milk', 'Keep refrigerated below 4°C', true, 3, 'cat_dairy', 'tax_5', 5, 'PACK', 34.000, 'store_mum_01', 'DailyMart Express (Mumbai)'),
('prd_02', '200100102002', 'Whole Wheat Bread 400g', 40.00, 'Whole wheat flour, yeast, water', 'Fresh daily bake', true, 5, 'cat_bakery', 'tax_0', 0, 'PACK', 122.000, 'store_mum_01', 'DailyMart Express (Mumbai)'),
('prd_03', '200100103003', 'Cold Coffee 200ml', 45.00, 'Milk, Arabica coffee beans, sugar', 'Ready to drink chilled', true, 30, 'cat_bev', 'tax_18', 18, 'BTL', 14.000, 'store_mum_01', 'DailyMart Express (Mumbai)'),
('prd_04', '200100104004', 'Royal Basmati Rice 1kg', 110.00, 'Aged Long Grain Basmati', 'Grade A premium rice', false, NULL, 'cat_staples', 'tax_5', 5, 'KG', 60.000, 'store_mum_01', 'DailyMart Express (Mumbai)'),
('prd_05', '200100105005', 'Dark Chocolate Cake 500g', 350.00, 'Cocoa, dark chocolate, flour, sugar', 'Eggless celebration cake', true, 2, 'cat_bakery', 'tax_18', 18, 'PACK', 12.000, 'store_mum_01', 'DailyMart Express (Mumbai)'),
('prd_06', '200100106006', 'Masala Potato Chips 100g', 20.00, 'Potatoes, edible oil, spices', 'Crispy fried snack', true, 60, 'cat_snacks', 'tax_12', 12, 'PACK', 57.000, 'store_mum_01', 'DailyMart Express (Mumbai)'),
('prd_07', '200100107007', 'Fresh Butter 200g', 65.00, 'Cream, salt', 'Store refrigerated', true, 45, 'cat_dairy', 'tax_12', 12, 'PACK', 31.000, 'store_mum_01', 'DailyMart Express (Mumbai)'),
('prd_08', '200100108008', 'Green Tea Bags 25s', 140.00, 'Natural green tea leaves', 'Antioxidant rich', true, 180, 'cat_bev', 'tax_5', 5, 'BOX', 18.000, 'store_mum_01', 'DailyMart Express (Mumbai)')
ON CONFLICT (product_number, store_id) DO NOTHING;

-- Pune Store Catalog (store_pune_02)
INSERT INTO products (id, product_number, name, cost, ingredients, notes, is_exp_date, days, category_id, tax_rate_id, tax_percent, unit, stock_quantity, store_id, store_name) VALUES
('prd_pune_01', '200100101001', 'Cow Milk 500ml Pouch (Pune)', 32.00, 'Pasteurized Cow Milk', 'Keep refrigerated below 4°C', true, 3, 'cat_dairy', 'tax_5', 5, 'PACK', 16.000, 'store_pune_02', 'DailyMart Supercenter (Pune)'),
('prd_pune_02', '200100102002', 'Whole Wheat Bread 400g', 42.00, 'Whole wheat flour, yeast, water', 'Fresh daily bake', true, 5, 'cat_bakery', 'tax_0', 0, 'PACK', 12.000, 'store_pune_02', 'DailyMart Supercenter (Pune)'),
('prd_pune_03', '200100103003', 'Cold Coffee 200ml', 35.00, 'Milk, Arabica coffee beans, sugar', 'Ready to drink chilled', true, 30, 'cat_bev', 'tax_18', 18, 'BTL', 8.000, 'store_pune_02', 'DailyMart Supercenter (Pune)'),
('prd_pune_04', '200100104004', 'Royal Basmati Rice 1kg', 110.00, 'Aged Long Grain Basmati', 'Grade A premium rice', false, NULL, 'cat_staples', 'tax_5', 5, 'KG', 40.000, 'store_pune_02', 'DailyMart Supercenter (Pune)'),
('prd_pune_06', '200100106006', 'Masala Potato Chips 100g', 20.00, 'Potatoes, edible oil, spices', 'Crispy fried snack', true, 60, 'cat_snacks', 'tax_12', 12, 'PACK', 25.000, 'store_pune_02', 'DailyMart Supercenter (Pune)'),
('prd_pune_07', '200100107007', 'Fresh Butter 200g', 65.00, 'Cream, salt', 'Store refrigerated', true, 45, 'cat_dairy', 'tax_12', 12, 'PACK', 15.000, 'store_pune_02', 'DailyMart Supercenter (Pune)')
ON CONFLICT (product_number, store_id) DO NOTHING;

-- Bengaluru Store Catalog (store_blr_03)
INSERT INTO products (id, product_number, name, cost, ingredients, notes, is_exp_date, days, category_id, tax_rate_id, tax_percent, unit, stock_quantity, store_id, store_name) VALUES
('prd_blr_01', '200100101001', 'Cow Milk 500ml (Bengaluru)', 30.00, 'Pasteurized Cow Milk', 'Keep refrigerated below 4°C', true, 3, 'cat_dairy', 'tax_5', 5, 'PACK', 20.000, 'store_blr_03', 'DailyMart Hypermarket (Bengaluru)'),
('prd_blr_02', '200100102002', 'Whole Wheat Bread 400g (Bengaluru)', 40.00, 'Whole wheat flour, yeast, water', 'Fresh daily bake', true, 5, 'cat_bakery', 'tax_0', 0, 'PACK', 30.000, 'store_blr_03', 'DailyMart Hypermarket (Bengaluru)'),
('prd_blr_03', '200100103003', 'Cold Coffee 200ml (Bengaluru)', 45.00, 'Milk, Arabica coffee beans, sugar', 'Ready to drink chilled', true, 30, 'cat_bev', 'tax_18', 18, 'BTL', 15.000, 'store_blr_03', 'DailyMart Hypermarket (Bengaluru)'),
('prd_blr_04', '200100104004', 'Royal Basmati Rice 1kg (Bengaluru)', 110.00, 'Aged Long Grain Basmati', 'Grade A premium rice', false, NULL, 'cat_staples', 'tax_5', 5, 'KG', 50.000, 'store_blr_03', 'DailyMart Hypermarket (Bengaluru)')
ON CONFLICT (product_number, store_id) DO NOTHING;

INSERT INTO customers (id, name, mobile_number, gst_number, state, country, total_visits, total_spend) VALUES
('cust_01', 'Jay Sharma', '9876543210', '', 'Maharashtra', 'India', 14, 4250.00),
('cust_02', 'Priya Patel', '9820011223', '27AABCZ1234P1ZR', 'Maharashtra', 'India', 6, 8900.00),
('cust_03', 'Rahul Verma', '9819988776', '', 'Gujarat', 'India', 2, 620.00)
ON CONFLICT (id) DO NOTHING;

INSERT INTO vendors (id, vendor_code, name, address, city, pin, email, mobile_number, note) VALUES
('vnd_01', 'VND-101', 'Fresh Dairy Co-operative Ltd', 'Sector 4, MIDC Industrial Area', 'Pune', '411001', 'orders@freshdairy.com', '+91 98220 12345', 'Net 15 days payment terms'),
('vnd_02', 'VND-102', 'Golden Crust Bakers LLP', 'Plot 88, Andheri West', 'Mumbai', '400053', 'dispatch@goldencrust.in', '+91 98210 98765', 'Daily morning delivery by 7 AM'),
('vnd_03', 'VND-103', 'Royal Agro Commodities Pvt Ltd', 'Grain Market Yard', 'Nagpur', '440008', 'sales@royalagro.com', '+91 98230 45678', 'Bulk staples supplier')
ON CONFLICT (id) DO NOTHING;

INSERT INTO return_reasons (id, name) VALUES
('ret_01', 'Expired Goods'),
('ret_02', 'Damaged Packaging / Seal Broken'),
('ret_03', 'Quality Defect / Discoloration'),
('ret_04', 'Excess Delivery Beyond PO'),
('ret_05', 'Short Shelf-Life Delivered')
ON CONFLICT (id) DO NOTHING;

INSERT INTO purchase_orders (id, document_number, vendor_id, vendor_name, store_id, status, total_amount, items) VALUES
('po_01', 'PO-2026-00045', 'vnd_01', 'Fresh Dairy Co-operative Ltd', 'store_mum_01', 'Received', 2600.00, '[{"ProductId": "prd_01", "ProductName": "Cow Milk 500ml", "Quantity": 100, "Rate": 26.00, "DeliveryDate": "2026-10-04"}]'::jsonb),
('po_02', 'PO-2026-00046', 'vnd_02', 'Golden Crust Bakers LLP', 'store_mum_01', 'Partially Received', 1800.00, '[{"ProductId": "prd_02", "ProductName": "Whole Wheat Bread 400g", "Quantity": 50, "Rate": 32.00, "DeliveryDate": "2026-10-05"}]'::jsonb),
('po_03', 'PO-2026-00047', 'vnd_03', 'Royal Agro Commodities Pvt Ltd', 'store_mum_01', 'Sent', 9500.00, '[{"ProductId": "prd_04", "ProductName": "Royal Basmati Rice 1kg", "Quantity": 100, "Rate": 95.00, "DeliveryDate": "2026-10-08"}]'::jsonb)
ON CONFLICT (id) DO NOTHING;

INSERT INTO material_inward (id, purchase_order_id, vendor_id, vendor_name, store_id, store_name, is_po_available, items) VALUES
('inw_01', 'po_01', 'vnd_01', 'Fresh Dairy Co-operative Ltd', 'store_mum_01', 'DailyMart Express (Mumbai)', true, '[{"ProductId": "prd_01", "ProductName": "Cow Milk 500ml", "OrderedQty": 100, "ReceivedQty": 100, "Rate": 26.00, "ExpiryDate": "2026-10-07", "Barcode": "200100101001"}]'::jsonb)
ON CONFLICT (id) DO NOTHING;

INSERT INTO material_returns (id, document_number, vendor_id, vendor_name, store_id, material_return_id, return_reason, total_return_amount, status, items) VALUES
('mrn_01', 'MRN-2026-00012', 'vnd_01', 'Fresh Dairy Co-operative Ltd', 'store_mum_01', 'ret_01', 'Expired Goods', 780.00, 'Dispatched to Supplier', '[{"ProductId": "prd_01", "ProductName": "Cow Milk 500ml", "BatchBarcode": "200100101001", "Quantity": 30, "Rate": 26.00, "Total": 780.00}]'::jsonb),
('mrn_02', 'MRN-2026-00013', 'vnd_02', 'Golden Crust Bakers LLP', 'store_mum_01', 'ret_02', 'Damaged Packaging / Seal Broken', 480.00, 'Credit Note Pending', '[{"ProductId": "prd_02", "ProductName": "Whole Wheat Bread 400g", "BatchBarcode": "200100102002", "Quantity": 15, "Rate": 32.00, "Total": 480.00}]'::jsonb)
ON CONFLICT (id) DO NOTHING;

INSERT INTO invoices (id, document_number, customer_id, customer_name, mobile_number, store_id, store_name, subtotal, cgst, sgst, igst, round_off, amount, mode_of_payment, is_payment_received, is_share_receipt_through_sms, items) VALUES
('inv_101', 'INV-2627-000101', 'cust_01', 'Jay Sharma', '9876543210', 'store_mum_01', 'DailyMart Express (Mumbai)', 145.00, 4.88, 4.88, 0.00, 0.24, 155.00, 1, true, true, '[{"ProductId": "prd_01", "ProductName": "Cow Milk 500ml", "Quantity": 2, "Rate": 30.00, "Cgst": 1.50, "Sgst": 1.50, "Total": 63.00}, {"ProductId": "prd_03", "ProductName": "Cold Coffee 200ml", "Quantity": 2, "Rate": 45.00, "Cgst": 4.05, "Sgst": 4.05, "Total": 98.10}]'::jsonb),
('inv_102', 'INV-2627-000102', 'cust_02', 'Priya Patel', '9820011223', 'store_mum_01', 'DailyMart Express (Mumbai)', 350.00, 31.50, 31.50, 0.00, 0.00, 413.00, 0, true, false, '[{"ProductId": "prd_05", "ProductName": "Dark Chocolate Cake 500g", "Quantity": 1, "Rate": 350.00, "Cgst": 31.50, "Sgst": 31.50, "Total": 413.00}]'::jsonb)
ON CONFLICT (id) DO NOTHING;

INSERT INTO users (id, name, email, role, store, status, last_login) VALUES
('user_01', 'Jay Sharma', 'admin@dailymart.in', 'Admin', 'DailyMart Express (Mumbai)', 'Active', '2026-10-04, 07:45 PM'),
('user_02', 'Pooja Nair', 'cashier1@dailymart.in', 'Cashier', 'DailyMart Express (Mumbai)', 'Active', '2026-10-04, 06:12 PM'),
('user_03', 'Vikram Singh', 'inventory@dailymart.in', 'Inventory Manager', 'DailyMart Express (Mumbai)', 'Active', '2026-10-04, 05:30 PM')
ON CONFLICT (id) DO NOTHING;

INSERT INTO permissions_matrix (module, admin_perm, cashier_perm, inventory_perm) VALUES
('Dashboard', '{"view": true, "create": true, "edit": true, "delete": true, "export": true}', '{"view": false, "create": false, "edit": false, "delete": false, "export": false}', '{"view": false, "create": false, "edit": false, "delete": false, "export": false}'),
('POS Billing Terminal', '{"view": true, "create": true, "edit": true, "delete": true, "export": true}', '{"view": true, "create": true, "edit": true, "delete": false, "export": true}', '{"view": false, "create": false, "edit": false, "delete": false, "export": false}'),
('Invoices & Receipts', '{"view": true, "create": true, "edit": true, "delete": true, "export": true}', '{"view": true, "create": true, "edit": false, "delete": false, "export": true}', '{"view": false, "create": false, "edit": false, "delete": false, "export": false}'),
('Product Catalog', '{"view": true, "create": true, "edit": true, "delete": true, "export": true}', '{"view": true, "create": false, "edit": false, "delete": false, "export": false}', '{"view": true, "create": true, "edit": true, "delete": true, "export": true}'),
('Vendors Directory', '{"view": true, "create": true, "edit": true, "delete": true, "export": true}', '{"view": false, "create": false, "edit": false, "delete": false, "export": false}', '{"view": true, "create": true, "edit": true, "delete": false, "export": true}'),
('Purchase Orders', '{"view": true, "create": true, "edit": true, "delete": true, "export": true}', '{"view": false, "create": false, "edit": false, "delete": false, "export": false}', '{"view": true, "create": true, "edit": true, "delete": false, "export": true}'),
('Material Inward & Barcoding', '{"view": true, "create": true, "edit": true, "delete": true, "export": true}', '{"view": false, "create": false, "edit": false, "delete": false, "export": false}', '{"view": true, "create": true, "edit": true, "delete": false, "export": true}'),
('Vendor Material Returns', '{"view": true, "create": true, "edit": true, "delete": true, "export": true}', '{"view": false, "create": false, "edit": false, "delete": false, "export": false}', '{"view": true, "create": true, "edit": true, "delete": false, "export": true}'),
('Customer Directory', '{"view": true, "create": true, "edit": true, "delete": true, "export": true}', '{"view": true, "create": true, "edit": true, "delete": false, "export": false}', '{"view": false, "create": false, "edit": false, "delete": false, "export": false}'),
('Reports & Analytics', '{"view": true, "create": true, "edit": true, "delete": true, "export": true}', '{"view": false, "create": false, "edit": false, "delete": false, "export": false}', '{"view": true, "create": false, "edit": false, "delete": false, "export": true}'),
('Settings & Tax Slabs', '{"view": true, "create": true, "edit": true, "delete": true, "export": true}', '{"view": false, "create": false, "edit": false, "delete": false, "export": false}', '{"view": false, "create": false, "edit": false, "delete": false, "export": false}'),
('User Management & Roles', '{"view": true, "create": true, "edit": true, "delete": true, "export": true}', '{"view": false, "create": false, "edit": false, "delete": false, "export": false}', '{"view": false, "create": false, "edit": false, "delete": false, "export": false}')
ON CONFLICT (module) DO NOTHING;

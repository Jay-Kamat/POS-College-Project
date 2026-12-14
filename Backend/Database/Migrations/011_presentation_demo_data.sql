-- =============================================================================
-- Migration: 011_presentation_demo_data.sql
-- Description: Realistic demo data for the Mumbai store (store_mum_01): Maharashtra
--              vendors, customers, ~40 grocery products with stock batches and
--              unit labels, 30 days of sales, purchase orders, goods inwards and
--              vendor returns. Only adds rows: existing data and logins are untouched,
--              and no users are created.
--              Stock is consistent: each product's stock = its batches' remaining
--              quantity, and every movement is in stock_movements.
-- Target Database: PostgreSQL (pos_billing_db)
-- =============================================================================

DO $$
DECLARE
    v_store      CONSTANT varchar := 'store_mum_01';
    v_store_name varchar;
    v_prefix     varchar;
    v_tag        CONSTANT varchar := 'MUM01';
    v_now_ist    timestamp := (now() AT TIME ZONE 'Asia/Kolkata');
    v_today      date := (now() AT TIME ZONE 'Asia/Kolkata')::date;
    v_fy         varchar;
    v_cashier    varchar;
    v_admin      varchar;
    v_base_ms    bigint := (extract(epoch from now()) * 1000)::bigint;

    r            record;
    p            record;
    v_day        int;
    v_n          int;
    v_k          int;
    v_lines      int;
    v_inv_ts     timestamptz;
    v_inv_id     varchar;
    v_doc        varchar;
    v_seq        bigint;
    v_items      jsonb;
    v_sub        numeric;
    v_cgst       numeric;
    v_sgst       numeric;
    v_gross      numeric;
    v_amount     numeric;
    v_qty        numeric;
    v_line_sub   numeric;
    v_line_tax   numeric;
    v_cust_id    varchar;
    v_cust_name  varchar;
    v_cust_mob   varchar;
    v_mode       int;
    v_cancel     boolean;
    v_picked     varchar[];
    v_grn_id     varchar;
    v_grn_seq    bigint;
    v_grn_ts     timestamptz;
    v_line       int;
    v_batch_id   varchar;
    v_batch_no   varchar;
    v_exp        date;
    v_po_id      varchar;
BEGIN
    -- Run only where the Mumbai store exists, and only once
    SELECT name, COALESCE(NULLIF(BTRIM(invoice_prefix), ''), 'INV')
      INTO v_store_name, v_prefix
      FROM stores WHERE id = v_store;
    IF v_store_name IS NULL THEN
        RAISE NOTICE 'Demo data skipped: store % not found', v_store;
        RETURN;
    END IF;
    IF EXISTS (SELECT 1 FROM vendors WHERE id = 'vnd_demo_01') THEN
        RAISE NOTICE 'Demo data already present';
        RETURN;
    END IF;

    PERFORM setseed(0.4242);

    -- Financial year as the app writes it (April to March), e.g. 2627
    v_fy := CASE WHEN extract(month from v_today) >= 4
                 THEN to_char(v_today, 'YY') || to_char(v_today + interval '1 year', 'YY')
                 ELSE to_char(v_today - interval '1 year', 'YY') || to_char(v_today, 'YY') END;

    -- Existing logins are reused for "created by"; none are added
    SELECT id INTO v_cashier FROM users WHERE LOWER(email) = 'cashier1@dailymart.in' LIMIT 1;
    SELECT id INTO v_admin   FROM users WHERE LOWER(email) = 'admin@dailymart.in' LIMIT 1;
    v_cashier := COALESCE(v_cashier, v_admin, 'user_01');
    v_admin   := COALESCE(v_admin, v_cashier, 'user_01');

    -- -------------------------------------------------------------------------
    -- 1. Categories
    -- -------------------------------------------------------------------------
    INSERT INTO categories (id, name) VALUES
        ('cat_dairy', 'Dairy'), ('cat_bakery', 'Bakery'), ('cat_bev', 'Beverages'),
        ('cat_staples', 'Staples'), ('cat_snacks', 'Snacks'),
        ('cat_fnv', 'Fruits & Vegetables'), ('cat_personal', 'Personal Care'),
        ('cat_household', 'Household'), ('cat_spices', 'Spices & Masala')
    ON CONFLICT DO NOTHING;

    -- -------------------------------------------------------------------------
    -- 2. Vendors (Maharashtra suppliers)
    -- -------------------------------------------------------------------------
    INSERT INTO vendors (id, vendor_code, name, address, city, pin, email, mobile_number, note, created_at) VALUES
        ('vnd_demo_01', 'VND-MH01', 'Shree Krishna Dairy Farms', 'Gat No. 112, Shiroli MIDC', 'Kolhapur', '416122', 'orders@shreekrishnadairy.in', '+91 98220 41122', 'Milk and paneer delivered daily by 6 AM. Net 7 days.', now() - interval '60 days'),
        ('vnd_demo_02', 'VND-MH02', 'Pune Fresh Bakers', 'Shop 7, Market Yard, Gultekdi', 'Pune', '411037', 'dispatch@punefreshbakers.in', '+91 98230 55410', 'Bread and pav every morning; khari and biscuits weekly.', now() - interval '60 days'),
        ('vnd_demo_03', 'VND-MH03', 'Sahyadri Farmers Producer Co.', 'Gat No. 314/2, Mohadi, Dindori', 'Nashik', '422207', 'supply@sahyadrifpc.in', '+91 97660 21300', 'Farm-fresh vegetables and fruit, three times a week.', now() - interval '60 days'),
        ('vnd_demo_04', 'VND-MH04', 'Maharashtra Agro Traders', 'Plot 21, APMC Market, Ausa Road', 'Latur', '413512', 'sales@mhagrotraders.in', '+91 94220 87766', 'Rice, dal, atta and sugar. Net 30 days.', now() - interval '60 days'),
        ('vnd_demo_05', 'VND-MH05', 'Konkan Beverages & Snacks', 'Unit 9, Wagle Industrial Estate', 'Thane', '400604', 'orders@konkanbev.in', '+91 98190 33221', 'Sharbat, tea, coffee and farsan. Weekly route.', now() - interval '60 days'),
        ('vnd_demo_06', 'VND-MH06', 'Vasai FMCG Wholesale', 'Gala 14, Sativali Industrial Area', 'Vasai', '401208', 'vasaifmcg@gmail.com', '+91 99200 61845', 'Soap, toothpaste, detergents and cleaners.', now() - interval '60 days'),
        ('vnd_demo_07', 'VND-MH07', 'Rajgad Masala Udyog', 'Shivaji Peth, Near ST Stand', 'Satara', '415001', 'rajgadmasala@gmail.com', '+91 98500 12904', 'Home-style kanda lasun and goda masala.', now() - interval '60 days')
    ON CONFLICT DO NOTHING;
    IF (SELECT COUNT(*) FROM vendors WHERE id LIKE 'vnd_demo_%') < 7 THEN
        RAISE NOTICE 'Demo data skipped: a demo vendor code is already taken';
        RETURN;
    END IF;

    -- -------------------------------------------------------------------------
    -- 3. Customers (Mumbai store)
    -- -------------------------------------------------------------------------
    CREATE TEMP TABLE demo_customers (id varchar, name varchar, mobile varchar, gst varchar) ON COMMIT DROP;
    INSERT INTO demo_customers VALUES
        ('cust_demo_01', 'Aarav Patil', '9867012301', ''),
        ('cust_demo_02', 'Sneha Kulkarni', '9819023402', ''),
        ('cust_demo_03', 'Omkar Jadhav', '9821034503', ''),
        ('cust_demo_04', 'Pooja Deshpande', '9833045604', ''),
        ('cust_demo_05', 'Siddharth More', '9870056705', ''),
        ('cust_demo_06', 'Anjali Shinde', '9920067806', ''),
        ('cust_demo_07', 'Rohit Pawar', '9930078907', ''),
        ('cust_demo_08', 'Neha Joshi', '9769089008', ''),
        ('cust_demo_09', 'Aditya Gaikwad', '9004090109', ''),
        ('cust_demo_10', 'Kavya Chavan', '9757001210', ''),
        ('cust_demo_11', 'Prathamesh Kale', '9892012311', ''),
        ('cust_demo_12', 'Rutuja Bhosale', '9820023412', ''),
        ('cust_demo_13', 'Vaibhav Salunkhe', '9867034513', ''),
        ('cust_demo_14', 'Shruti Mane', '9819045614', ''),
        ('cust_demo_15', 'Tejas Kadam', '9821056715', ''),
        ('cust_demo_16', 'Mansi Gokhale', '9833067816', ''),
        ('cust_demo_17', 'Akash Thorat', '9870078917', ''),
        ('cust_demo_18', 'Pallavi Sawant', '9920089018', ''),
        ('cust_demo_19', 'Nikhil Wagh', '9930090119', ''),
        ('cust_demo_20', 'Sayali Phadke', '9769001220', ''),
        ('cust_demo_21', 'Harshad Naik', '9004012321', ''),
        ('cust_demo_22', 'Gauri Apte', '9757023422', ''),
        ('cust_demo_23', 'Swapnil Lokhande', '9892034523', ''),
        ('cust_demo_24', 'Hotel Sahyadri Caterers', '9820045624', '27AAKFH4521M1Z8'),
        ('cust_demo_25', 'Shree Ganesh Tiffin Services', '9867056725', '27ABPFS7810K1ZQ');

    INSERT INTO customers (id, name, mobile_number, gst_number, state, country, total_visits, total_spend, store_id, created_at)
    SELECT id, name, mobile, gst, 'Maharashtra', 'India', 0, 0, v_store, now() - interval '45 days'
      FROM demo_customers
    ON CONFLICT DO NOTHING;
    -- Only customers that really went in are used below
    DELETE FROM demo_customers d WHERE NOT EXISTS (SELECT 1 FROM customers c WHERE c.id = d.id);

    -- -------------------------------------------------------------------------
    -- 4. Products: price is before GST; days = shelf life (NULL = non-perishable)
    --    target = stock left on the shelf today; weight = how often it sells
    -- -------------------------------------------------------------------------
    CREATE TEMP TABLE demo_products (
        idx int, name varchar, unit varchar, price numeric, tax numeric, days int,
        cat varchar, vendor varchar, target numeric, weight int, notes varchar,
        id varchar, pnum varchar, sold numeric DEFAULT 0, returned numeric DEFAULT 0
    ) ON COMMIT DROP;
    INSERT INTO demo_products (idx, name, unit, price, tax, days, cat, vendor, target, weight, notes) VALUES
        ( 1, 'Full Cream Milk 1L',          'PCS',  64,  0,    3, 'cat_dairy',     'vnd_demo_01',  48, 14, 'Keep refrigerated below 4°C'),
        ( 2, 'Toned Milk 500ml',            'PCS',  27,  0,    3, 'cat_dairy',     'vnd_demo_01',  60, 12, 'Keep refrigerated below 4°C'),
        ( 3, 'Fresh Paneer 200g',           'PCS',  90,  5,    6, 'cat_dairy',     'vnd_demo_01',  22,  6, 'Malai paneer, vacuum packed'),
        ( 4, 'Masala Chaas 200ml',          'PCS',  15,  5,    5, 'cat_dairy',     'vnd_demo_01',  40,  6, 'Spiced buttermilk'),
        ( 5, 'Thick Curd 400g',             'PCS',  45,  5,    6, 'cat_dairy',     'vnd_demo_01',  30,  6, 'Set curd cup'),
        ( 6, 'Salted Butter 100g',          'PCS',  56, 12,  120, 'cat_dairy',     'vnd_demo_01',  26,  4, 'Store refrigerated'),
        ( 7, 'Cow Ghee 500ml',              'PCS', 340, 12,  270, 'cat_dairy',     'vnd_demo_01',   9,  2, 'Danedar cow ghee'),
        ( 8, 'Multigrain Bread 400g',       'PCS',  50,  0,    4, 'cat_bakery',    'vnd_demo_02',  24,  8, 'Baked fresh daily'),
        ( 9, 'Ladi Pav (6 pcs)',            'PCS',  30,  0,    3, 'cat_bakery',    'vnd_demo_02',  36, 10, 'Soft pav, baked fresh daily'),
        (10, 'Butter Khari 200g',           'PCS',  60, 18,   30, 'cat_bakery',    'vnd_demo_02',  28,  4, 'Flaky puff khari'),
        (11, 'Nankhatai 250g',              'PCS',  85, 18,   45, 'cat_bakery',    'vnd_demo_02',  12,  3, 'Eggless, ghee based'),
        (12, 'Onion (Nashik)',              'KG',   38,  0,   20, 'cat_fnv',       'vnd_demo_03',  85, 12, 'Red onion, sold loose'),
        (13, 'Potato',                      'KG',   32,  0,   20, 'cat_fnv',       'vnd_demo_03',  70, 11, 'Sold loose'),
        (14, 'Tomato (Hybrid)',             'KG',   40,  0,    6, 'cat_fnv',       'vnd_demo_03',  30,  9, 'Sold loose'),
        (15, 'Robusta Banana (1 dozen)',    'PCS',  60,  0,    4, 'cat_fnv',       'vnd_demo_03',  18,  5, 'Ripe, ready to eat'),
        (16, 'Nagpur Orange',               'KG',   80,  0,   10, 'cat_fnv',       'vnd_demo_03',  25,  4, 'Seasonal, sold loose'),
        (17, 'Sona Masoori Rice 5kg',       'PCS', 340,  5, NULL, 'cat_staples',   'vnd_demo_04',  20,  3, 'Aged rice'),
        (18, 'Indrayani Rice',              'KG',   72,  5, NULL, 'cat_staples',   'vnd_demo_04',  95,  4, 'Fragrant Maval rice, sold loose'),
        (19, 'Chakki Atta 5kg',             'PCS', 245,  5, NULL, 'cat_staples',   'vnd_demo_04',  24,  4, 'Whole wheat flour'),
        (20, 'Toor Dal 1kg',                'PCS', 165,  5, NULL, 'cat_staples',   'vnd_demo_04',  40,  5, 'Unpolished'),
        (21, 'Moong Dal 1kg',               'PCS', 140,  5, NULL, 'cat_staples',   'vnd_demo_04',  30,  3, 'Yellow split'),
        (22, 'Sugar',                       'KG',   46,  5, NULL, 'cat_staples',   'vnd_demo_04', 110,  6, 'Sold loose'),
        (23, 'Jowar Flour 1kg',             'PCS',  70,  5,   60, 'cat_staples',   'vnd_demo_04',  16,  2, 'For bhakri'),
        (24, 'Groundnut Oil 1L',            'PCS', 185,  5,  180, 'cat_staples',   'vnd_demo_04',  34,  4, 'Filtered, cold pressed'),
        (25, 'Kokum Sharbat 750ml',         'PCS', 150, 12,  365, 'cat_bev',       'vnd_demo_05',  18,  2, 'Konkan kokum syrup'),
        (26, 'Masala Tea 250g',             'PCS', 135,  5,  365, 'cat_bev',       'vnd_demo_05',  27,  4, 'CTC tea with masala'),
        (27, 'Instant Coffee 50g',          'PCS', 160, 18,  540, 'cat_bev',       'vnd_demo_05',   8,  2, 'Pure coffee granules'),
        (28, 'Mineral Water 1L',            'PCS',  20, 18,  180, 'cat_bev',       'vnd_demo_05',  96,  7, 'Packaged drinking water'),
        (29, 'Bhakarwadi 250g',             'PCS',  80, 12,   60, 'cat_snacks',    'vnd_demo_05',  32,  5, 'Pune style, spicy'),
        (30, 'Farsan Mix 400g',             'PCS',  95, 12,   90, 'cat_snacks',    'vnd_demo_05',  25,  4, 'Chivda and sev mix'),
        (31, 'Salted Peanuts 200g',         'PCS',  45, 12,  120, 'cat_snacks',    'vnd_demo_05',  44,  4, 'Roasted'),
        (32, 'Neem Soap 100g (Pack of 4)',  'PCS', 120, 18, NULL, 'cat_personal',  'vnd_demo_06',  22,  3, 'Herbal bathing bar'),
        (33, 'Herbal Toothpaste 150g',      'PCS',  95, 18, NULL, 'cat_personal',  'vnd_demo_06',  31,  3, 'With clove and neem'),
        (34, 'Coconut Hair Oil 300ml',      'PCS', 140, 18, NULL, 'cat_personal',  'vnd_demo_06',  19,  2, 'Pure coconut oil'),
        (35, 'Dishwash Bar 300g',           'PCS',  30, 18, NULL, 'cat_household', 'vnd_demo_06',  58,  4, 'Lemon'),
        (36, 'Detergent Powder 1kg',        'PCS', 110, 18, NULL, 'cat_household', 'vnd_demo_06',  37,  3, 'Front and top load'),
        (37, 'Floor Cleaner 1L',            'PCS', 160, 18, NULL, 'cat_household', 'vnd_demo_06',  14,  2, 'Pine fragrance'),
        (38, 'Kanda Lasun Masala 200g',     'PCS', 110,  5,  270, 'cat_spices',    'vnd_demo_07',  26,  3, 'Kolhapuri style'),
        (39, 'Goda Masala 100g',            'PCS',  75,  5,  270, 'cat_spices',    'vnd_demo_07',  21,  2, 'Traditional Maharashtrian'),
        (40, 'Turmeric Powder 200g',        'PCS',  60,  5,  365, 'cat_spices',    'vnd_demo_07',  35,  3, 'Rajapuri haldi');

    UPDATE demo_products
       SET id   = 'prd_' || (v_base_ms + idx) || lpad(to_hex(idx), 4, '0'),
           pnum = '8907100' || lpad(idx::text, 6, '0');

    INSERT INTO products (id, product_number, name, cost, notes, is_exp_date, days, category_id, tax_rate_id,
                          tax_percent, stock_quantity, unit, store_id, store_name, created_at, created_id)
    SELECT id, pnum, name, price, notes, days IS NOT NULL, days, cat, 'tax_' || tax::int,
           tax, 0, unit, v_store, v_store_name, now() - interval '40 days', v_admin
      FROM demo_products
    ON CONFLICT DO NOTHING;
    -- A product number already used in this store is left alone
    DELETE FROM demo_products d WHERE NOT EXISTS (SELECT 1 FROM products x WHERE x.id = d.id);

    -- -------------------------------------------------------------------------
    -- 5. Sales: the last 30 days, 9 AM to 9:30 PM, busier at weekends
    -- -------------------------------------------------------------------------
    CREATE TEMP TABLE demo_sales (inv_id varchar, ts timestamptz, product_id varchar, qty numeric, cancelled boolean) ON COMMIT DROP;
    CREATE TEMP TABLE demo_invoices (id varchar, ts timestamptz, cust_id varchar, cust_name varchar, mobile varchar,
                                     sub numeric, cgst numeric, sgst numeric, round_off numeric, amount numeric,
                                     mode int, items jsonb, cancelled boolean) ON COMMIT DROP;

    FOR v_day IN REVERSE 30..0 LOOP
        v_n := CASE WHEN extract(isodow from v_today - v_day) IN (6, 7) THEN 13 ELSE 9 END
               + floor(random() * 5)::int;
        FOR v_k IN 1..v_n LOOP
            v_inv_ts := ((v_today - v_day)::timestamp
                         + make_interval(mins => 540 + floor(random() * 750)::int, secs => floor(random() * 60)::int))
                        AT TIME ZONE 'Asia/Kolkata';
            -- Today's bills only up to now
            CONTINUE WHEN v_inv_ts > now() - interval '10 minutes';

            v_inv_id := 'inv_' || (extract(epoch from v_inv_ts) * 1000)::bigint || lpad(v_k::text, 2, '0');
            v_lines  := 1 + floor(random() * 4)::int;
            v_items  := '[]'::jsonb;
            v_sub := 0; v_cgst := 0; v_sgst := 0;
            v_picked := ARRAY[]::varchar[];
            v_cancel := (v_day BETWEEN 1 AND 28) AND random() < 0.02;

            FOR p IN
                SELECT * FROM demo_products
                 ORDER BY -ln(1 - random()) / weight   -- weighted random pick
                 LIMIT v_lines
            LOOP
                v_qty := CASE WHEN p.unit = 'KG'
                              THEN (ARRAY[0.25, 0.5, 0.5, 1, 1, 1, 1.5, 2])[1 + floor(random() * 8)::int]
                              ELSE (ARRAY[1, 1, 1, 1, 2, 2, 3])[1 + floor(random() * 7)::int] END;
                v_line_sub := round(p.price * v_qty, 2);
                v_line_tax := round(v_line_sub * p.tax / 200, 2);   -- each of CGST and SGST
                v_sub  := v_sub + v_line_sub;
                v_cgst := v_cgst + v_line_tax;
                v_sgst := v_sgst + v_line_tax;
                v_items := v_items || jsonb_build_object(
                    'Cgst', v_line_tax, 'Igst', 0, 'Rate', p.price, 'Sgst', v_line_tax, 'Unit', p.unit,
                    'Total', v_line_sub + 2 * v_line_tax, 'Quantity', v_qty, 'Subtotal', v_line_sub,
                    'LabelCode', NULL, 'ProductId', p.id, 'TaxPercent', p.tax, 'LabelUnitId', NULL,
                    'ProductName', p.name, 'ProductNumber', p.pnum);
                INSERT INTO demo_sales VALUES (v_inv_id, v_inv_ts, p.id, v_qty, v_cancel);
            END LOOP;
            CONTINUE WHEN jsonb_array_length(v_items) = 0;

            v_gross  := v_sub + v_cgst + v_sgst;
            v_amount := round(v_gross);
            v_mode   := CASE WHEN random() < 0.45 THEN 0 WHEN random() < 0.85 THEN 1 ELSE 2 END;

            -- About 6 in 10 bills are for a known customer
            v_cust_id := NULL; v_cust_name := NULL; v_cust_mob := NULL;
            IF random() < 0.6 THEN
                SELECT id, name, mobile INTO v_cust_id, v_cust_name, v_cust_mob
                  FROM demo_customers ORDER BY random() LIMIT 1;
            END IF;

            INSERT INTO demo_invoices VALUES (
                v_inv_id, v_inv_ts, v_cust_id, COALESCE(v_cust_name, 'Walk-in Customer'), COALESCE(v_cust_mob, ''),
                v_sub, v_cgst, v_sgst, v_amount - v_gross, v_amount, v_mode, v_items, v_cancel);
        END LOOP;
    END LOOP;

    -- Invoice numbers come from the store's own sequence, in date order
    FOR r IN SELECT * FROM demo_invoices ORDER BY ts LOOP
        INSERT INTO document_sequences (store_id, doc_type, financial_year, last_number, updated_at)
        VALUES (v_store, 'INV', v_fy, 101, NOW())
        ON CONFLICT (store_id, doc_type, financial_year)
        DO UPDATE SET last_number = document_sequences.last_number + 1, updated_at = NOW()
        RETURNING last_number INTO v_seq;
        v_doc := v_prefix || '-' || v_fy || '-' || lpad(v_seq::text, 6, '0');

        INSERT INTO invoices (id, document_number, date, customer_id, customer_name, mobile_number, store_id, store_name,
                              subtotal, cgst, sgst, igst, round_off, amount, mode_of_payment, is_payment_received,
                              is_share_receipt_through_sms, cancellation_reason, items, record_status,
                              created_at, updated_at, created_id, updated_id)
        VALUES (r.id, v_doc, r.ts, r.cust_id, r.cust_name, r.mobile, v_store, v_store_name,
                r.sub, r.cgst, r.sgst, 0, r.round_off, r.amount, r.mode, true,
                r.cust_id IS NOT NULL AND random() < 0.5,
                CASE WHEN r.cancelled THEN 'Customer changed mind before leaving the counter' END,
                r.items, CASE WHEN r.cancelled THEN 1 ELSE 0 END,
                r.ts, CASE WHEN r.cancelled THEN r.ts + interval '6 minutes' ELSE r.ts END, v_cashier, v_cashier);
    END LOOP;

    -- Customer visit counts and spend
    UPDATE customers c
       SET total_visits = s.visits, total_spend = s.spend, updated_at = now()
      FROM (SELECT cust_id, COUNT(*) AS visits, SUM(amount) AS spend
              FROM demo_invoices WHERE NOT cancelled AND cust_id IS NOT NULL GROUP BY cust_id) s
     WHERE c.id = s.cust_id;

    UPDATE demo_products d
       SET sold = COALESCE((SELECT SUM(qty) FROM demo_sales s WHERE s.product_id = d.id AND NOT s.cancelled), 0);

    -- A few goods sent back to suppliers (see vendor returns below)
    UPDATE demo_products SET returned = CASE idx WHEN 3 THEN 6 WHEN 8 THEN 5 WHEN 14 THEN 8 WHEN 29 THEN 4 ELSE 0 END;

    -- -------------------------------------------------------------------------
    -- 6. Goods inwards (GRNs), stock batches and unit labels
    --    Older GRN (~33 days ago) covers what was sold and returned;
    --    a fresh GRN (1-2 days ago) is today's shelf stock.
    --    Two near-expiry and two expired lots feed the expiry report.
    -- -------------------------------------------------------------------------
    CREATE TEMP TABLE demo_batches (product_id varchar, grn_id varchar, ts timestamptz, batch_id varchar, batch_no varchar,
                                    expiry date, qty_received numeric, qty_remaining numeric, cost numeric) ON COMMIT DROP;

    FOR r IN
        SELECT vendor, g.age, g.kind
          FROM (SELECT DISTINCT vendor FROM demo_products) v
         CROSS JOIN (VALUES (33, 'old'), (2, 'fresh')) AS g(age, kind)
         UNION ALL
        SELECT 'vnd_demo_05', 38, 'aging'
         UNION ALL
        SELECT 'vnd_demo_02', 24, 'aging'
         ORDER BY 2 DESC
    LOOP
        v_grn_ts := ((v_today - r.age)::timestamp + interval '8 hours 30 minutes') AT TIME ZONE 'Asia/Kolkata';
        INSERT INTO document_sequences (store_id, doc_type, financial_year, last_number, updated_at)
        VALUES (v_store, 'GRN', v_fy, 101, NOW())
        ON CONFLICT (store_id, doc_type, financial_year)
        DO UPDATE SET last_number = document_sequences.last_number + 1, updated_at = NOW()
        RETURNING last_number INTO v_grn_seq;
        v_grn_id := 'inw_' || (extract(epoch from v_grn_ts) * 1000)::bigint || right(r.vendor, 2);
        v_line := 0;
        v_items := '[]'::jsonb;

        FOR p IN
            SELECT * FROM demo_products d
             WHERE d.vendor = r.vendor
               AND (   (r.kind = 'old'   AND d.sold + d.returned > 0)
                    OR (r.kind = 'fresh' AND d.target > 0)
                    OR (r.kind = 'aging' AND d.idx IN (25, 30, 10, 11)))
             ORDER BY d.idx
        LOOP
            v_line := v_line + 1;
            v_batch_no := 'BAT-' || to_char(v_today - r.age, 'YYYYMMDD') || '-' || lpad(v_grn_seq::text, 4, '0') || v_tag || '-' || v_line;
            v_batch_id := 'bat_' || (extract(epoch from v_grn_ts) * 1000)::bigint || lpad(p.idx::text, 3, '0');
            v_qty := CASE r.kind WHEN 'old' THEN p.sold + p.returned
                                 WHEN 'fresh' THEN p.target
                                 ELSE CASE p.idx WHEN 25 THEN 4 WHEN 30 THEN 6 WHEN 10 THEN 5 ELSE 3 END END;
            v_exp := CASE
                        WHEN p.days IS NULL THEN NULL
                        -- aging lots: two already past expiry, two expiring within a week
                        WHEN r.kind = 'aging' THEN v_today + CASE p.idx WHEN 25 THEN -3 WHEN 30 THEN 4 WHEN 10 THEN -1 ELSE 2 END
                        ELSE (v_today - r.age) + p.days END;
            -- A fresh lot must not already be expired: give it at least two days
            IF r.kind = 'fresh' AND v_exp IS NOT NULL AND v_exp <= v_today + 1 THEN
                v_exp := v_today + 2;
            END IF;

            INSERT INTO demo_batches VALUES (
                p.id, v_grn_id, v_grn_ts, v_batch_id, v_batch_no, v_exp, v_qty,
                CASE r.kind WHEN 'old' THEN 0 ELSE v_qty END, round(p.price * 0.82, 2));

            v_items := v_items || jsonb_build_object(
                'ProductId', p.id, 'ProductName', p.name, 'ProductNumber', p.pnum, 'Barcode', p.pnum,
                'OrderedQty', v_qty, 'ReceivedQty', v_qty, 'Rate', round(p.price * 0.82, 2),
                'BatchNo', v_batch_no, 'ExpiryDate', to_char(v_exp, 'YYYY-MM-DD'), 'Unit', p.unit);
        END LOOP;

        IF v_line > 0 THEN
            INSERT INTO material_inward (id, purchase_order_id, vendor_id, vendor_name, date, is_po_available, items,
                                         created_at, updated_at, store_id, store_name)
            SELECT v_grn_id, NULL, r.vendor, v.name, v_grn_ts, false, v_items, v_grn_ts, v_grn_ts, v_store, v_store_name
              FROM vendors v WHERE v.id = r.vendor;
        END IF;
    END LOOP;

    INSERT INTO stock_batches (id, product_id, store_id, grn_id, batch_no, expiry_date, qty_received, qty_remaining,
                               cost_price, created_at, updated_at)
    SELECT batch_id, product_id, v_store, grn_id, batch_no, expiry, qty_received, qty_remaining, cost, ts, ts
      FROM demo_batches;

    -- One label per packed unit left on the shelf (loose KG goods are weighed, not labelled)
    INSERT INTO label_units (id, store_id, product_id, batch_id, grn_id, code, status, created_at)
    SELECT 'lbl_' || b.batch_id || '_' || lpad(s::text, 3, '0'), v_store, b.product_id, b.batch_id, b.grn_id,
           d.pnum || '-' || b.batch_no || '-' || lpad(s::text, 3, '0'), 'InStock', b.ts
      FROM demo_batches b
      JOIN demo_products d ON d.id = b.product_id
     CROSS JOIN LATERAL generate_series(1, b.qty_remaining::int) s
     WHERE d.unit = 'PCS' AND b.qty_remaining > 0;

    -- Stock on hand = what is left in the batches
    UPDATE products x
       SET stock_quantity = COALESCE((SELECT SUM(qty_remaining) FROM demo_batches b WHERE b.product_id = x.id), 0),
           updated_at = now()
     WHERE x.id IN (SELECT id FROM demo_products);

    -- -------------------------------------------------------------------------
    -- 7. Purchase orders (store's PO sequence)
    -- -------------------------------------------------------------------------
    FOR r IN
        SELECT * FROM (VALUES
            ('vnd_demo_04', 34, 'Received',           ARRAY[17, 19, 20, 22]),
            ('vnd_demo_01', 33, 'Received',           ARRAY[1, 2, 3, 6]),
            ('vnd_demo_05', 20, 'Received',           ARRAY[26, 28, 29]),
            ('vnd_demo_06', 12, 'Partially Received', ARRAY[32, 33, 35, 36]),
            ('vnd_demo_03',  3, 'Received',           ARRAY[12, 13, 14]),
            ('vnd_demo_07',  1, 'Sent',               ARRAY[38, 39, 40]),
            ('vnd_demo_04',  0, 'Sent',               ARRAY[18, 21, 23, 24]),
            ('vnd_demo_02',  9, 'Cancelled',          ARRAY[10, 11])
        ) AS t(vendor, age, status, idxs)
        ORDER BY age DESC
    LOOP
        INSERT INTO document_sequences (store_id, doc_type, financial_year, last_number, updated_at)
        VALUES (v_store, 'PO', v_fy, 101, NOW())
        ON CONFLICT (store_id, doc_type, financial_year)
        DO UPDATE SET last_number = document_sequences.last_number + 1, updated_at = NOW()
        RETURNING last_number INTO v_seq;
        v_grn_ts := ((v_today - r.age)::timestamp + interval '11 hours') AT TIME ZONE 'Asia/Kolkata';
        v_po_id := 'po_' || (extract(epoch from v_grn_ts) * 1000)::bigint || right(r.vendor, 2);

        SELECT COALESCE(jsonb_agg(jsonb_build_object(
                   'ProductId', d.id, 'ProductName', d.name, 'ProductNumber', d.pnum, 'Unit', d.unit,
                   'Quantity', CASE WHEN d.unit = 'KG' THEN 100 ELSE 48 END,
                   'Rate', round(d.price * 0.82, 2),
                   'DeliveryDate', to_char(v_today - r.age + 2, 'YYYY-MM-DD')) ORDER BY d.idx), '[]'::jsonb),
               COALESCE(SUM(round(d.price * 0.82, 2) * CASE WHEN d.unit = 'KG' THEN 100 ELSE 48 END), 0)
          INTO v_items, v_amount
          FROM demo_products d WHERE d.idx = ANY (r.idxs);
        CONTINUE WHEN jsonb_array_length(v_items) = 0;

        INSERT INTO purchase_orders (id, document_number, vendor_id, vendor_name, store_id, date, status, total_amount,
                                     items, created_at, updated_at)
        SELECT v_po_id, 'PO-' || v_fy || '-' || lpad(v_seq::text, 6, '0'), r.vendor, v.name, v_store, v_grn_ts,
               r.status, v_amount, v_items, v_grn_ts, v_grn_ts
          FROM vendors v WHERE v.id = r.vendor
        ON CONFLICT DO NOTHING;
    END LOOP;

    -- -------------------------------------------------------------------------
    -- 8. Vendor material returns (taken out of the older GRN lots)
    -- -------------------------------------------------------------------------
    FOR r IN
        SELECT * FROM (VALUES
            (3,  20, 'ret_02', 'Damaged Packaging / Seal Broken', 'Dispatched to Supplier'),
            (8,  15, 'ret_01', 'Expired Goods',                   'Credit Note Settled'),
            (14,  6, 'ret_03', 'Quality Defect / Discoloration',  'Credit Note Pending'),
            (29,  2, 'ret_05', 'Short Shelf-Life Delivered',      'Credit Note Pending')
        ) AS t(idx, age, reason_id, reason, status)
        ORDER BY age DESC
    LOOP
        SELECT * INTO p FROM demo_products WHERE idx = r.idx;
        CONTINUE WHEN p.id IS NULL OR p.returned <= 0;
        INSERT INTO document_sequences (store_id, doc_type, financial_year, last_number, updated_at)
        VALUES (v_store, 'MRN', v_fy, 101, NOW())
        ON CONFLICT (store_id, doc_type, financial_year)
        DO UPDATE SET last_number = document_sequences.last_number + 1, updated_at = NOW()
        RETURNING last_number INTO v_seq;
        v_grn_ts := ((v_today - r.age)::timestamp + interval '16 hours') AT TIME ZONE 'Asia/Kolkata';
        SELECT batch_no INTO v_batch_no FROM demo_batches WHERE product_id = p.id ORDER BY ts LIMIT 1;

        INSERT INTO material_returns (id, document_number, date, vendor_id, vendor_name, store_id, material_return_id,
                                      return_reason, total_return_amount, status, items, created_at, updated_at)
        SELECT 'mrn_' || (extract(epoch from v_grn_ts) * 1000)::bigint || lpad(r.idx::text, 2, '0'),
               'MRN-' || v_fy || '-' || lpad(v_seq::text, 6, '0'), v_grn_ts, p.vendor, v.name, v_store,
               r.reason_id, r.reason, round(p.price * 0.82, 2) * p.returned, r.status,
               jsonb_build_array(jsonb_build_object(
                   'ProductId', p.id, 'ProductName', p.name, 'BatchBarcode', v_batch_no,
                   'Quantity', p.returned, 'Rate', round(p.price * 0.82, 2),
                   'Total', round(p.price * 0.82, 2) * p.returned)),
               v_grn_ts, v_grn_ts
          FROM vendors v WHERE v.id = p.vendor
        ON CONFLICT DO NOTHING;

        INSERT INTO demo_sales VALUES ('RETURN:' || r.reason, v_grn_ts, p.id, -p.returned, false);
    END LOOP;

    -- -------------------------------------------------------------------------
    -- 9. Stock movement ledger: inwards, sales, cancellations and returns,
    --    with a running balance per product
    -- -------------------------------------------------------------------------
    CREATE TEMP TABLE demo_moves (id varchar, product_id varchar, batch_id varchar, mtype varchar, delta numeric,
                                  ref varchar, by_user varchar, ts timestamptz) ON COMMIT DROP;

    INSERT INTO demo_moves
    SELECT 'mov_' || b.batch_id, b.product_id, b.batch_id, 'INWARD', b.qty_received, b.grn_id, v_admin, b.ts
      FROM demo_batches b;

    INSERT INTO demo_moves
    SELECT 'mov_' || s.inv_id || '_' || row_number() OVER (PARTITION BY s.inv_id ORDER BY s.product_id),
           s.product_id,
           (SELECT b.batch_id FROM demo_batches b WHERE b.product_id = s.product_id ORDER BY b.ts LIMIT 1),
           'SALE', -s.qty, s.inv_id, v_cashier, s.ts
      FROM demo_sales s WHERE s.inv_id NOT LIKE 'RETURN:%';

    INSERT INTO demo_moves
    SELECT 'mov_' || s.inv_id || '_c' || row_number() OVER (PARTITION BY s.inv_id ORDER BY s.product_id),
           s.product_id,
           (SELECT b.batch_id FROM demo_batches b WHERE b.product_id = s.product_id ORDER BY b.ts LIMIT 1),
           'SALE_CANCEL', s.qty, s.inv_id, v_cashier, s.ts + interval '6 minutes'
      FROM demo_sales s WHERE s.cancelled;

    INSERT INTO demo_moves
    SELECT 'mov_ret_' || s.product_id, s.product_id,
           (SELECT b.batch_id FROM demo_batches b WHERE b.product_id = s.product_id ORDER BY b.ts LIMIT 1),
           'RETURN_OUTWARD', s.qty, NULL, v_admin, s.ts
      FROM demo_sales s WHERE s.inv_id LIKE 'RETURN:%';

    INSERT INTO stock_movements (id, product_id, store_id, batch_id, movement_type, qty_delta, qty_after,
                                 reference_doc, created_by, created_at)
    SELECT id, product_id, v_store, batch_id, mtype, delta,
           SUM(delta) OVER (PARTITION BY product_id ORDER BY ts, mtype, id),
           ref, by_user, ts
      FROM demo_moves
    ON CONFLICT DO NOTHING;

    RAISE NOTICE 'Demo data added: % products, % invoices', (SELECT COUNT(*) FROM demo_products), (SELECT COUNT(*) FROM demo_invoices);
END $$;

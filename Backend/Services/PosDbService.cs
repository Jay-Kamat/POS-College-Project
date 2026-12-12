using System.Data;
using System.Text.Json;
using Dapper;
using Npgsql;
using PosBackend.Data;
using PosBackend.Models;

namespace PosBackend.Services;

public class PosDbService
{
    private readonly IDbConnectionFactory _connectionFactory;

    public PosDbService(IDbConnectionFactory connectionFactory)
    {
        _connectionFactory = connectionFactory;
    }

    public IDbConnection CreateConn() => _connectionFactory.CreateConnection();

    private static string? GetJsonString(JsonElement el, params string[] names)
    {
        if (el.ValueKind != JsonValueKind.Object) return null;
        foreach (var prop in el.EnumerateObject())
        {
            foreach (var n in names)
            {
                if (string.Equals(prop.Name, n, StringComparison.OrdinalIgnoreCase))
                {
                    if (prop.Value.ValueKind == JsonValueKind.String)
                        return prop.Value.GetString();
                    if (prop.Value.ValueKind == JsonValueKind.Number)
                        return prop.Value.GetRawText();
                }
            }
        }
        return null;
    }

    private static decimal GetJsonDecimal(JsonElement el, params string[] names)
    {
        if (el.ValueKind != JsonValueKind.Object) return 0m;
        foreach (var prop in el.EnumerateObject())
        {
            foreach (var n in names)
            {
                if (string.Equals(prop.Name, n, StringComparison.OrdinalIgnoreCase))
                {
                    if (prop.Value.ValueKind == JsonValueKind.Number)
                        return prop.Value.GetDecimal();
                    if (prop.Value.ValueKind == JsonValueKind.String && decimal.TryParse(prop.Value.GetString(), out var d))
                        return d;
                }
            }
        }
        return 0m;
    }

    private static int GetJsonInt(JsonElement el, params string[] names)
    {
        if (el.ValueKind != JsonValueKind.Object) return 0;
        foreach (var prop in el.EnumerateObject())
        {
            foreach (var n in names)
            {
                if (string.Equals(prop.Name, n, StringComparison.OrdinalIgnoreCase))
                {
                    if (prop.Value.ValueKind == JsonValueKind.Number && prop.Value.TryGetInt32(out var i))
                        return i;
                    if (prop.Value.ValueKind == JsonValueKind.Number)
                        return (int)prop.Value.GetDecimal();
                    if (prop.Value.ValueKind == JsonValueKind.String && int.TryParse(prop.Value.GetString(), out var parsed))
                        return parsed;
                }
            }
        }
        return 0;
    }

    private static bool TryGetJsonProperty(JsonElement el, out JsonElement value, params string[] names)
    {
        value = default;
        if (el.ValueKind != JsonValueKind.Object) return false;
        foreach (var prop in el.EnumerateObject())
        {
            foreach (var n in names)
            {
                if (string.Equals(prop.Name, n, StringComparison.OrdinalIgnoreCase))
                {
                    value = prop.Value;
                    return true;
                }
            }
        }
        return false;
    }

    public static string GetCurrentFinancialYear(DateTime? date = null)
    {
        var d = date ?? DateTime.UtcNow;
        int startYear = d.Month >= 4 ? d.Year : d.Year - 1;
        int endYear = startYear + 1;
        return $"{startYear % 100:D2}{endYear % 100:D2}";
    }

    public async Task<long> AllocateDocumentSequenceAsync(string storeId, string docType, string financialYear, IDbTransaction tx)
    {
        var sql = @"
            INSERT INTO document_sequences (store_id, doc_type, financial_year, last_number, updated_at)
            VALUES (@StoreId, @DocType, @FY, 101, NOW())
            ON CONFLICT (store_id, doc_type, financial_year)
            DO UPDATE SET last_number = document_sequences.last_number + 1, updated_at = NOW()
            RETURNING last_number;
        ";
        return await tx.Connection!.ExecuteScalarAsync<long>(sql, new {
            StoreId = storeId,
            DocType = docType.ToUpperInvariant(),
            FY = financialYear
        }, transaction: tx);
    }

    // -------------------------------------------------------------
    // Products
    // -------------------------------------------------------------
    public async Task<IEnumerable<Product>> GetProductsAsync(string? categoryId, string? searchTerm, string? storeId = null)
    {
        using var conn = CreateConn();
        var sql = @"SELECT p.id as Id, p.product_number as ProductNumber, p.name as Name, p.cost as Cost, 
                           COALESCE(p.unit, 'PCS') as Unit, p.ingredients as Ingredients, p.notes as Notes, 
                           p.is_exp_date as IsExpDate, p.days as Days, p.category_id as CategoryId, 
                           COALESCE(c.name, p.category_id) as CategoryName, p.tax_rate_id as TaxRateId, 
                           p.tax_percent as TaxPercent, p.stock_quantity as StockQuantity, 
                           p.store_id as StoreId, COALESCE(s.name, p.store_id) as StoreName,
                           p.record_status as RecordStatus, p.created_at as Created, p.updated_at as Updated 
                    FROM products p
                    LEFT JOIN categories c ON p.category_id = c.id
                    LEFT JOIN stores s ON p.store_id = s.id
                    WHERE p.record_status = 0";
        var p = new DynamicParameters();

        if (!string.IsNullOrWhiteSpace(storeId))
        {
            sql += " AND p.store_id = @StoreId";
            p.Add("StoreId", storeId.Trim());
        }
        else
        {
            sql += " AND (p.store_id = 'store_mum_01' OR p.store_id IS NULL)";
        }

        if (!string.IsNullOrEmpty(categoryId) && categoryId != "cat_all")
        {
            sql += " AND p.category_id = @CategoryId";
            p.Add("CategoryId", categoryId);
        }

        if (!string.IsNullOrWhiteSpace(searchTerm))
        {
            sql += " AND (LOWER(p.name) LIKE @Search OR LOWER(p.product_number) LIKE @Search OR LOWER(COALESCE(p.ingredients, '')) LIKE @Search)";
            p.Add("Search", $"%{searchTerm.Trim().ToLower()}%");
        }

        sql += " ORDER BY p.created_at DESC";
        return await conn.QueryAsync<Product>(sql, p);
    }

    public async Task<Product?> GetProductByIdAsync(string id, string? storeId = null)
    {
        using var conn = CreateConn();
        var sql = @"SELECT p.id as Id, p.product_number as ProductNumber, p.name as Name, p.cost as Cost, 
                           COALESCE(p.unit, 'PCS') as Unit, p.ingredients as Ingredients, p.notes as Notes, 
                           p.is_exp_date as IsExpDate, p.days as Days, p.category_id as CategoryId, 
                           COALESCE(c.name, p.category_id) as CategoryName, p.tax_rate_id as TaxRateId, 
                           p.tax_percent as TaxPercent, p.stock_quantity as StockQuantity, 
                           p.store_id as StoreId, COALESCE(s.name, p.store_id) as StoreName,
                           p.record_status as RecordStatus, p.created_at as Created, p.updated_at as Updated 
                    FROM products p
                    LEFT JOIN categories c ON p.category_id = c.id
                    LEFT JOIN stores s ON p.store_id = s.id
                    WHERE (p.id = @Id OR p.product_number = @Id) AND p.record_status = 0";
        var p = new DynamicParameters();
        p.Add("Id", id);
        if (!string.IsNullOrWhiteSpace(storeId))
        {
            sql += " AND p.store_id = @StoreId";
            p.Add("StoreId", storeId.Trim());
        }
        sql += " LIMIT 1";
        return await conn.QueryFirstOrDefaultAsync<Product>(sql, p);
    }

    public async Task<Product?> GetProductByBarcodeAsync(string barcode, string? storeId = null)
    {
        var clean = barcode?.Trim() ?? "";
        if (string.IsNullOrEmpty(clean)) return null;

        if (clean.StartsWith("{") && clean.EndsWith("}"))
        {
            try
            {
                using var doc = JsonDocument.Parse(clean);
                var root = doc.RootElement;
                if (root.TryGetProperty("barcode", out var bc)) clean = bc.GetString() ?? clean;
                else if (root.TryGetProperty("ProductNumber", out var pn)) clean = pn.GetString() ?? clean;
                else if (root.TryGetProperty("id", out var pid)) clean = pid.GetString() ?? clean;
            }
            catch { }
        }

        if (clean.Contains('/'))
        {
            var parts = clean.Split('/');
            clean = parts[^1];
        }

        var baseCode = clean.Contains('-') ? clean.Split('-')[0].Trim() : clean;

        using var conn = CreateConn();
        var sql = @"SELECT p.id as Id, p.product_number as ProductNumber, p.name as Name, p.cost as Cost, 
                           COALESCE(p.unit, 'PCS') as Unit, p.ingredients as Ingredients, p.notes as Notes, 
                           p.is_exp_date as IsExpDate, p.days as Days, p.category_id as CategoryId, 
                           COALESCE(c.name, p.category_id) as CategoryName, p.tax_rate_id as TaxRateId, 
                           p.tax_percent as TaxPercent, p.stock_quantity as StockQuantity, 
                           p.store_id as StoreId, COALESCE(s.name, p.store_id) as StoreName,
                           p.record_status as RecordStatus, p.created_at as Created, p.updated_at as Updated 
                    FROM products p
                    LEFT JOIN categories c ON p.category_id = c.id
                    LEFT JOIN stores s ON p.store_id = s.id
                    WHERE (p.product_number = @Code OR p.id = @Code OR LOWER(p.product_number) = LOWER(@Code)
                           OR p.product_number = @BaseCode OR p.id = @BaseCode OR LOWER(p.product_number) = LOWER(@BaseCode)) 
                      AND p.record_status = 0";
        var p = new DynamicParameters();
        p.Add("Code", clean);
        p.Add("BaseCode", baseCode);

        if (!string.IsNullOrWhiteSpace(storeId))
        {
            sql += " AND (p.store_id = @StoreId OR p.store_id IS NULL)";
            p.Add("StoreId", storeId.Trim());
        }
        sql += " LIMIT 1";

        return await conn.QueryFirstOrDefaultAsync<Product>(sql, p);
    }

    public async Task<Product> CreateProductAsync(Product p)
    {
        var id = $"prd_{DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()}";
        var pNum = string.IsNullOrWhiteSpace(p.ProductNumber) ? $"200100{DateTimeOffset.UtcNow.ToUnixTimeMilliseconds().ToString()[^6..]}" : p.ProductNumber;
        var targetStoreId = string.IsNullOrWhiteSpace(p.StoreId) ? "store_mum_01" : p.StoreId.Trim();
        
        var taxRateId = p.TaxRateId;
        if (string.IsNullOrEmpty(taxRateId))
        {
            taxRateId = p.TaxPercent switch
            {
                0 => "tax_0",
                5 => "tax_5",
                12 => "tax_12",
                18 => "tax_18",
                28 => "tax_28",
                _ => "tax_5"
            };
        }

        using var conn = CreateConn();
        var sql = @"
            INSERT INTO products (id, product_number, name, cost, unit, ingredients, notes, is_exp_date, days, category_id, tax_rate_id, tax_percent, stock_quantity, store_id, record_status, created_id, updated_id)
            VALUES (@Id, @ProductNumber, @Name, @Cost, COALESCE(@Unit, 'PCS'), @Ingredients, @Notes, @IsExpDate, @Days, @CategoryId, @TaxRateId, @TaxPercent, @StockQuantity, @StoreId, 0, 'user_01', 'user_01')
            RETURNING id as Id, product_number as ProductNumber, name as Name, cost as Cost, COALESCE(unit, 'PCS') as Unit, ingredients as Ingredients, notes as Notes, is_exp_date as IsExpDate, days as Days, category_id as CategoryId, tax_rate_id as TaxRateId, tax_percent as TaxPercent, stock_quantity as StockQuantity, store_id as StoreId, record_status as RecordStatus, created_at as Created, updated_at as Updated;
        ";
        return await conn.QuerySingleAsync<Product>(sql, new {
            Id = id,
            ProductNumber = pNum,
            p.Name,
            p.Cost,
            Unit = string.IsNullOrWhiteSpace(p.Unit) ? "PCS" : p.Unit.ToUpper(),
            Ingredients = p.Ingredients ?? "",
            Notes = p.Notes ?? "",
            p.IsExpDate,
            Days = p.IsExpDate ? p.Days : null,
            CategoryId = string.IsNullOrEmpty(p.CategoryId) ? "cat_dairy" : p.CategoryId,
            TaxRateId = taxRateId,
            TaxPercent = p.TaxPercent,
            StockQuantity = p.StockQuantity >= 0 ? p.StockQuantity : 0,
            StoreId = targetStoreId
        });
    }

    public async Task<Product?> UpdateProductAsync(string id, Product p)
    {
        var taxRateId = p.TaxRateId;
        if (string.IsNullOrEmpty(taxRateId))
        {
            taxRateId = p.TaxPercent switch
            {
                0 => "tax_0",
                5 => "tax_5",
                12 => "tax_12",
                18 => "tax_18",
                28 => "tax_28",
                _ => "tax_5"
            };
        }

        using var conn = CreateConn();
        var sql = @"
            UPDATE products
            SET name = COALESCE(@Name, name),
                cost = COALESCE(@Cost, cost),
                unit = COALESCE(@Unit, unit),
                ingredients = COALESCE(@Ingredients, ingredients),
                notes = COALESCE(@Notes, notes),
                is_exp_date = @IsExpDate,
                days = @Days,
                category_id = COALESCE(@CategoryId, category_id),
                tax_rate_id = COALESCE(@TaxRateId, tax_rate_id),
                tax_percent = COALESCE(@TaxPercent, tax_percent),
                stock_quantity = COALESCE(@StockQuantity, stock_quantity),
                product_number = COALESCE(@ProductNumber, product_number),
                updated_at = NOW()
            WHERE id = @Id
            RETURNING id as Id, product_number as ProductNumber, name as Name, cost as Cost, COALESCE(unit, 'PCS') as Unit, ingredients as Ingredients, notes as Notes, is_exp_date as IsExpDate, days as Days, category_id as CategoryId, tax_rate_id as TaxRateId, tax_percent as TaxPercent, stock_quantity as StockQuantity, store_id as StoreId, record_status as RecordStatus, created_at as Created, updated_at as Updated;
        ";
        return await conn.QueryFirstOrDefaultAsync<Product>(sql, new {
            Id = id,
            p.Name,
            p.Cost,
            Unit = string.IsNullOrWhiteSpace(p.Unit) ? null : p.Unit.ToUpper(),
            p.Ingredients,
            p.Notes,
            p.IsExpDate,
            Days = p.IsExpDate ? p.Days : null,
            p.CategoryId,
            TaxRateId = taxRateId,
            p.TaxPercent,
            p.StockQuantity,
            ProductNumber = string.IsNullOrWhiteSpace(p.ProductNumber) ? null : p.ProductNumber
        });
    }

    public async Task<bool> DeleteProductAsync(string id)
    {
        using var conn = CreateConn();
        var rows = await conn.ExecuteAsync("UPDATE products SET record_status = 1, updated_at = NOW() WHERE id = @Id", new { Id = id });
        return rows > 0;
    }

    public async Task<object> GetProductStatsAsync(string? storeId = null)
    {
        using var conn = CreateConn();
        var sql = @"
            SELECT 
                COUNT(*) as totalproducts,
                COUNT(CASE WHEN stock_quantity <= 15 THEN 1 END) as lowstockcount,
                COUNT(CASE WHEN is_exp_date = true THEN 1 END) as perishablecount,
                COALESCE(SUM(stock_quantity), 0) as totalstockunits,
                COALESCE(SUM(cost * stock_quantity), 0) as totalvaluation
            FROM products 
            WHERE record_status = 0
        ";
        var p = new DynamicParameters();
        if (!string.IsNullOrWhiteSpace(storeId))
        {
            sql += " AND store_id = @StoreId";
            p.Add("StoreId", storeId.Trim());
        }
        else
        {
            sql += " AND (store_id = 'store_mum_01' OR store_id IS NULL)";
        }

        var row = await conn.QueryFirstOrDefaultAsync(sql, p);
        int totalProducts = row != null ? (int)(row.totalproducts ?? 0) : 0;
        int lowStockCount = row != null ? (int)(row.lowstockcount ?? 0) : 0;
        int perishableCount = row != null ? (int)(row.perishablecount ?? 0) : 0;
        decimal totalStockUnits = row != null ? (decimal)(row.totalstockunits ?? 0) : 0m;
        decimal totalValuation = row != null ? (decimal)(row.totalvaluation ?? 0) : 0m;

        return new
        {
            TotalProducts = totalProducts,
            LowStockCount = lowStockCount,
            PerishableCount = perishableCount,
            TotalStockUnits = totalStockUnits,
            TotalValuation = totalValuation
        };
    }

    // -------------------------------------------------------------
    // Categories & Tax Rates
    // -------------------------------------------------------------
    public async Task<IEnumerable<Category>> GetCategoriesAsync()
    {
        using var conn = CreateConn();
        return await conn.QueryAsync<Category>("SELECT id as Id, name as Name, record_status as RecordStatus FROM categories WHERE record_status = 0 ORDER BY id");
    }

    public async Task<Category> CreateCategoryAsync(string name)
    {
        var id = $"cat_{DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()}";
        using var conn = CreateConn();
        return await conn.QuerySingleAsync<Category>("INSERT INTO categories (id, name) VALUES (@Id, @Name) RETURNING id as Id, name as Name, record_status as RecordStatus", new { Id = id, Name = name });
    }

    public async Task<IEnumerable<TaxRate>> GetTaxRatesAsync()
    {
        using var conn = CreateConn();
        return await conn.QueryAsync<TaxRate>("SELECT id as Id, name as Name, igst as IGST, cgst as CGST, sgst as SGST FROM tax_rates WHERE record_status = 0 ORDER BY igst");
    }

    public async Task<TaxRate> CreateTaxRateAsync(TaxRate t)
    {
        using var conn = CreateConn();
        var id = string.IsNullOrEmpty(t.Id) ? $"tax_{DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()}" : t.Id;
        var cgst = t.CGST > 0 ? t.CGST : (t.IGST / 2m);
        var sgst = t.SGST > 0 ? t.SGST : (t.IGST / 2m);
        var sql = "INSERT INTO tax_rates (id, name, igst, cgst, sgst) VALUES (@Id, @Name, @IGST, @CGST, @SGST) RETURNING id as Id, name as Name, igst as IGST, cgst as CGST, sgst as SGST";
        return await conn.QuerySingleAsync<TaxRate>(sql, new { Id = id, t.Name, t.IGST, CGST = cgst, SGST = sgst });
    }

    // -------------------------------------------------------------
    // Customers
    // -------------------------------------------------------------
    public async Task<IEnumerable<Customer>> GetCustomersAsync(string? search)
    {
        using var conn = CreateConn();
        var sql = "SELECT id as Id, name as Name, mobile_number as MobileNumber, gst_number as GstNumber, state as State, country as Country, total_visits as TotalVisits, total_spend as TotalSpend, record_status as RecordStatus, created_at as Created, updated_at as Updated FROM customers WHERE record_status = 0";
        var p = new DynamicParameters();
        if (!string.IsNullOrWhiteSpace(search))
        {
            sql += " AND (LOWER(name) LIKE @Search OR mobile_number LIKE @Search OR LOWER(COALESCE(gst_number, '')) LIKE @Search)";
            p.Add("Search", $"%{search.Trim().ToLower()}%");
        }
        sql += " ORDER BY created_at DESC";
        return await conn.QueryAsync<Customer>(sql, p);
    }

    public async Task<Customer?> GetCustomerByMobileAsync(string mobile)
    {
        var clean = new string(mobile.Where(char.IsDigit).ToArray());
        using var conn = CreateConn();
        var sql = "SELECT id as Id, name as Name, mobile_number as MobileNumber, gst_number as GstNumber, state as State, country as Country, total_visits as TotalVisits, total_spend as TotalSpend, record_status as RecordStatus, created_at as Created, updated_at as Updated FROM customers WHERE mobile_number = @Mobile AND record_status = 0 LIMIT 1";
        return await conn.QueryFirstOrDefaultAsync<Customer>(sql, new { Mobile = clean });
    }

    public async Task<Customer> CreateCustomerAsync(Customer c)
    {
        var clean = new string((c.MobileNumber ?? "").Where(char.IsDigit).ToArray());
        using var conn = CreateConn();

        var existing = await conn.QueryFirstOrDefaultAsync<Customer>(
            "SELECT id as Id, name as Name, mobile_number as MobileNumber, gst_number as GstNumber, state as State, country as Country, total_visits as TotalVisits, total_spend as TotalSpend, record_status as RecordStatus FROM customers WHERE mobile_number = @Mobile AND record_status = 0 LIMIT 1",
            new { Mobile = clean }
        );

        if (existing != null)
        {
            var updateSql = @"
                UPDATE customers
                SET name = @Name,
                    gst_number = COALESCE(@GstNumber, gst_number),
                    state = COALESCE(@State, state),
                    updated_at = NOW()
                WHERE id = @Id
                RETURNING id as Id, name as Name, mobile_number as MobileNumber, gst_number as GstNumber, state as State, country as Country, total_visits as TotalVisits, total_spend as TotalSpend, record_status as RecordStatus;
            ";
            return await conn.QuerySingleAsync<Customer>(updateSql, new {
                Name = c.Name,
                GstNumber = c.GstNumber ?? "",
                State = string.IsNullOrEmpty(c.State) ? "Maharashtra" : c.State,
                Id = existing.Id
            });
        }

        var id = $"cust_{DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()}";
        var insertSql = @"
            INSERT INTO customers (id, name, mobile_number, gst_number, state, country, total_visits, total_spend)
            VALUES (@Id, @Name, @Mobile, @GstNumber, @State, 'India', 1, 0)
            RETURNING id as Id, name as Name, mobile_number as MobileNumber, gst_number as GstNumber, state as State, country as Country, total_visits as TotalVisits, total_spend as TotalSpend, record_status as RecordStatus;
        ";
        return await conn.QuerySingleAsync<Customer>(insertSql, new {
            Id = id,
            c.Name,
            Mobile = clean,
            GstNumber = c.GstNumber ?? "",
            State = string.IsNullOrEmpty(c.State) ? "Maharashtra" : c.State
        });
    }

    public async Task<Customer?> UpdateCustomerAsync(string id, Customer c)
    {
        using var conn = CreateConn();
        var sql = @"
            UPDATE customers
            SET name = COALESCE(@Name, name),
                mobile_number = COALESCE(@MobileNumber, mobile_number),
                gst_number = COALESCE(@GstNumber, gst_number),
                state = COALESCE(@State, state),
                updated_at = NOW()
            WHERE id = @Id
            RETURNING id as Id, name as Name, mobile_number as MobileNumber, gst_number as GstNumber, state as State, country as Country, total_visits as TotalVisits, total_spend as TotalSpend, record_status as RecordStatus;
        ";
        return await conn.QueryFirstOrDefaultAsync<Customer>(sql, new {
            Id = id,
            c.Name,
            c.MobileNumber,
            c.GstNumber,
            c.State
        });
    }

    public async Task<Customer?> GetCustomerByIdAsync(string id)
    {
        using var conn = CreateConn();
        var sql = "SELECT id as Id, name as Name, mobile_number as MobileNumber, gst_number as GstNumber, state as State, country as Country, total_visits as TotalVisits, total_spend as TotalSpend, record_status as RecordStatus, created_at as Created, updated_at as Updated FROM customers WHERE id = @Id AND record_status = 0 LIMIT 1";
        return await conn.QueryFirstOrDefaultAsync<Customer>(sql, new { Id = id });
    }

    public async Task<object> GetCustomerStatsAsync()
    {
        using var conn = CreateConn();
        var sql = @"
            SELECT 
                COUNT(*) FILTER (WHERE record_status = 0) AS TotalCustomers,
                COUNT(*) FILTER (WHERE record_status = 0 AND gst_number IS NOT NULL AND TRIM(gst_number) <> '') AS B2bClients,
                COALESCE(SUM(total_visits) FILTER (WHERE record_status = 0), 0) AS TotalVisits,
                COALESCE(SUM(total_spend) FILTER (WHERE record_status = 0), 0) AS CumulativeRevenue
            FROM customers;
        ";
        var stats = await conn.QueryFirstOrDefaultAsync<dynamic>(sql);
        return new
        {
            totalCustomers = (long)(stats?.totalcustomers ?? 0),
            b2bClients = (long)(stats?.b2bclients ?? 0),
            totalVisits = (long)(stats?.totalvisits ?? 0),
            cumulativeRevenue = (decimal)(stats?.cumulativerevenue ?? 0m)
        };
    }

    public async Task<IEnumerable<dynamic>> GetCustomerInvoicesAsync(string customerId, string? mobile)
    {
        using var conn = CreateConn();
        var cleanMobile = new string((mobile ?? "").Where(char.IsDigit).ToArray());
        var sql = @"
            SELECT id as Id, document_number as DocumentNumber, date as Date, amount as Amount, 
                   mode_of_payment as ModeOfPayment, record_status as RecordStatus
            FROM invoices 
            WHERE (customer_id = @CustomerId OR (mobile_number = @Mobile AND @Mobile <> ''))
            ORDER BY date DESC
            LIMIT 10;
        ";
        return await conn.QueryAsync(sql, new { CustomerId = customerId, Mobile = cleanMobile });
    }

    public async Task<bool> DeleteCustomerAsync(string id)
    {
        using var conn = CreateConn();
        var rows = await conn.ExecuteAsync("UPDATE customers SET record_status = 1, updated_at = NOW() WHERE id = @Id", new { Id = id });
        return rows > 0;
    }

    // -------------------------------------------------------------
    // Staged Buckets (Held Carts in PostgreSQL)
    // -------------------------------------------------------------
    public async Task<IEnumerable<dynamic>> GetBucketsAsync(string? storeId = null)
    {
        using var conn = CreateConn();
        var sql = "SELECT id as Id, bucket_number as BucketNumber, customer_name as CustomerName, items_count as ItemsCount, total as Total, cart_data as CartDataRaw, timestamp as Timestamp, store_id as StoreId FROM staged_buckets WHERE record_status = 0";
        var p = new DynamicParameters();
        if (!string.IsNullOrWhiteSpace(storeId))
        {
            sql += " AND store_id = @StoreId";
            p.Add("StoreId", storeId.Trim());
        }
        sql += " ORDER BY created_at DESC";
        var rows = await conn.QueryAsync(sql, p);
        var result = new List<dynamic>();
        foreach (var r in rows)
        {
            object? cartData = null;
            if (r.cartdataraw != null)
            {
                try { cartData = JsonSerializer.Deserialize<object>((string)r.cartdataraw.ToString()); } catch { }
            }
            result.Add(new
            {
                id = (string)r.id,
                bucketNumber = (string)r.bucketnumber,
                customerName = (string)(r.customername ?? "Walk-in"),
                itemsCount = (int)(r.itemscount ?? 0),
                total = (decimal)(r.total ?? 0m),
                cartData = cartData,
                timestamp = (string)(r.timestamp ?? ""),
                storeId = (string)(r.storeid ?? "store_mum_01")
            });
        }
        return result;
    }

    public async Task<dynamic> SaveBucketAsync(JsonElement bucket, string? storeId = null)
    {
        using var conn = CreateConn();
        var id = GetJsonString(bucket, "id") ?? $"bkt_held_{DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()}";
        var bucketNum = GetJsonString(bucket, "bucketNumber") ?? "BKT-01";
        var custName = GetJsonString(bucket, "customerName") ?? "Walk-in";
        var itemsCount = GetJsonInt(bucket, "itemsCount");
        var total = GetJsonDecimal(bucket, "total");
        var time = GetJsonString(bucket, "timestamp") ?? DateTime.UtcNow.ToString("HH:mm");
        var cartDataJson = TryGetJsonProperty(bucket, out var cdProp, "cartData") ? cdProp.GetRawText() : "{}";
        var requestedStoreId = GetJsonString(bucket, "storeId");
        var targetStoreId = !string.IsNullOrWhiteSpace(storeId)
            ? storeId.Trim()
            : (!string.IsNullOrWhiteSpace(requestedStoreId) ? requestedStoreId.Trim() : "store_mum_01");

        var sql = @"
            INSERT INTO staged_buckets (id, bucket_number, customer_name, items_count, total, cart_data, timestamp, store_id, record_status)
            VALUES (@Id, @BucketNumber, @CustomerName, @ItemsCount, @Total, @CartData::jsonb, @Timestamp, @StoreId, 0)
            ON CONFLICT (id) DO UPDATE
            SET bucket_number = EXCLUDED.bucket_number,
                customer_name = EXCLUDED.customer_name,
                items_count = EXCLUDED.items_count,
                total = EXCLUDED.total,
                cart_data = EXCLUDED.cart_data,
                timestamp = EXCLUDED.timestamp,
                store_id = EXCLUDED.store_id,
                record_status = 0;
        ";

        await conn.ExecuteAsync(sql, new {
            Id = id,
            BucketNumber = bucketNum,
            CustomerName = custName,
            ItemsCount = itemsCount,
            Total = total,
            CartData = cartDataJson,
            Timestamp = time,
            StoreId = targetStoreId
        });

        return new { id, bucketNumber = bucketNum, customerName = custName, itemsCount, total, timestamp = time, storeId = targetStoreId };
    }

    // -------------------------------------------------------------
    // Stock holds: server-side record of stock taken off the shelf by open carts
    // -------------------------------------------------------------
    private static Task AddHeldStockAsync(NpgsqlConnection conn, NpgsqlTransaction tx, string storeId, string productId, decimal qty)
    {
        return conn.ExecuteAsync(
            @"INSERT INTO stock_holds (store_id, product_id, held_qty, updated_at)
              VALUES (@StoreId, @ProdId, @Qty, NOW())
              ON CONFLICT (store_id, product_id)
              DO UPDATE SET held_qty = stock_holds.held_qty + EXCLUDED.held_qty, updated_at = NOW()",
            new { StoreId = storeId, ProdId = productId, Qty = qty },
            transaction: tx
        );
    }

    // Takes up to `wanted` from the product's held stock and returns how much was actually held.
    private static async Task<decimal> TakeHeldStockAsync(NpgsqlConnection conn, NpgsqlTransaction tx, string storeId, string productId, decimal wanted)
    {
        if (wanted <= 0m) return 0m;
        var held = await conn.QueryFirstOrDefaultAsync<decimal?>(
            "SELECT held_qty FROM stock_holds WHERE store_id = @StoreId AND product_id = @ProdId FOR UPDATE",
            new { StoreId = storeId, ProdId = productId },
            transaction: tx
        ) ?? 0m;

        var take = Math.Min(held, wanted);
        if (take > 0m)
        {
            await conn.ExecuteAsync(
                "UPDATE stock_holds SET held_qty = held_qty - @Take, updated_at = NOW() WHERE store_id = @StoreId AND product_id = @ProdId",
                new { Take = take, StoreId = storeId, ProdId = productId },
                transaction: tx
            );
        }
        return take;
    }

    // Returns one cart line's held stock to the shelf, never more than the server recorded as held.
    private static async Task<decimal> ReleaseHeldLineAsync(NpgsqlConnection conn, NpgsqlTransaction tx, string pId, string pNum, decimal qty, string storeId, string? labelUnitId, string? labelCode)
    {
        var prodId = await conn.QueryFirstOrDefaultAsync<string?>(
            @"SELECT id FROM products
              WHERE (id = @Id OR product_number = @Id OR id = @PNum OR product_number = @PNum)
                AND (store_id = @StoreId OR store_id IS NULL)
                AND record_status = 0
              ORDER BY (store_id IS NULL), id
              LIMIT 1
              FOR UPDATE",
            new { Id = pId, PNum = pNum, StoreId = storeId },
            transaction: tx
        );
        if (prodId == null) return 0m;

        var released = await TakeHeldStockAsync(conn, tx, storeId, prodId, qty);
        if (released <= 0m) return 0m;

        await conn.ExecuteAsync(
            "UPDATE products SET stock_quantity = stock_quantity + @Qty, updated_at = NOW() WHERE id = @Id",
            new { Qty = released, Id = prodId },
            transaction: tx
        );

        if (!string.IsNullOrWhiteSpace(labelUnitId) || !string.IsNullOrWhiteSpace(labelCode))
        {
            await conn.ExecuteAsync(
                @"UPDATE label_units 
                  SET status = 'InStock' 
                  WHERE (id = @LblId OR code = @LblCode) AND status = 'Reserved'",
                new { LblId = labelUnitId ?? "", LblCode = labelCode ?? "" },
                transaction: tx
            );
        }
        return released;
    }

    public async Task<(bool success, decimal newStock, string message)> ReserveBucketItemAsync(string productId, decimal quantity, string? labelUnitId = null, string? labelCode = null, string? storeId = null)
    {
        var targetStoreId = !string.IsNullOrWhiteSpace(storeId) ? storeId.Trim() : "store_mum_01";
        var pId = productId?.Trim() ?? "";
        if (string.IsNullOrWhiteSpace(pId) || quantity <= 0)
            return (false, 0, "Invalid product or quantity");

        using var conn = (NpgsqlConnection)CreateConn();
        await conn.OpenAsync();
        using var tx = await conn.BeginTransactionAsync(IsolationLevel.ReadCommitted);
        try
        {
            var prod = await conn.QueryFirstOrDefaultAsync(
                @"SELECT id, name, stock_quantity 
                  FROM products 
                  WHERE (id = @Id OR product_number = @Id) 
                    AND (store_id = @StoreId OR store_id IS NULL) 
                    AND record_status = 0 
                  FOR UPDATE",
                new { Id = pId, StoreId = targetStoreId },
                transaction: tx
            );

            if (prod == null)
            {
                prod = await conn.QueryFirstOrDefaultAsync(
                    @"SELECT id, name, stock_quantity 
                      FROM products 
                      WHERE (id = @Id OR product_number = @Id) 
                        AND record_status = 0 
                      FOR UPDATE",
                    new { Id = pId },
                    transaction: tx
                );
            }

            if (prod == null)
            {
                await tx.RollbackAsync();
                return (false, 0, "Product not found");
            }

            decimal currentStock = Convert.ToDecimal(prod.stock_quantity ?? 0m);
            if (currentStock < quantity)
            {
                await tx.RollbackAsync();
                return (false, currentStock, $"Insufficient stock. Only {currentStock} available in inventory.");
            }

            decimal updatedStock = Math.Max(0m, currentStock - quantity);
            await conn.ExecuteAsync(
                @"UPDATE products 
                  SET stock_quantity = @NewStock, updated_at = NOW() 
                  WHERE id = @Id",
                new { NewStock = updatedStock, Id = (string)prod.id },
                transaction: tx
            );

            // Record the hold so the server can check later releases and checkouts against it
            await AddHeldStockAsync(conn, tx, targetStoreId, (string)prod.id, quantity);

            if (!string.IsNullOrWhiteSpace(labelUnitId) || !string.IsNullOrWhiteSpace(labelCode))
            {
                await conn.ExecuteAsync(
                    @"UPDATE label_units 
                      SET status = 'Reserved' 
                      WHERE (id = @LblId OR code = @LblCode) AND status = 'InStock'",
                    new { LblId = labelUnitId ?? "", LblCode = labelCode ?? "" },
                    transaction: tx
                );
            }

            await tx.CommitAsync();
            return (true, updatedStock, "Stock reserved in bucket successfully");
        }
        catch
        {
            await tx.RollbackAsync();
            throw;
        }
    }

    public async Task<(bool success, decimal newStock, string message)> ReleaseBucketItemAsync(string productId, decimal quantity, string? labelUnitId = null, string? labelCode = null, string? storeId = null)
    {
        var targetStoreId = !string.IsNullOrWhiteSpace(storeId) ? storeId.Trim() : "store_mum_01";
        var pId = productId?.Trim() ?? "";
        if (string.IsNullOrWhiteSpace(pId) || quantity <= 0)
            return (false, 0, "Invalid product or quantity");

        using var conn = (NpgsqlConnection)CreateConn();
        await conn.OpenAsync();
        using var tx = await conn.BeginTransactionAsync(IsolationLevel.ReadCommitted);
        try
        {
            var prod = await conn.QueryFirstOrDefaultAsync(
                @"SELECT id, name, stock_quantity 
                  FROM products 
                  WHERE (id = @Id OR product_number = @Id) 
                    AND (store_id = @StoreId OR store_id IS NULL) 
                    AND record_status = 0 
                  FOR UPDATE",
                new { Id = pId, StoreId = targetStoreId },
                transaction: tx
            );

            if (prod == null)
            {
                prod = await conn.QueryFirstOrDefaultAsync(
                    @"SELECT id, name, stock_quantity 
                      FROM products 
                      WHERE (id = @Id OR product_number = @Id) 
                        AND record_status = 0 
                      FOR UPDATE",
                    new { Id = pId },
                    transaction: tx
                );
            }

            if (prod == null)
            {
                await tx.RollbackAsync();
                return (false, 0, "Product not found");
            }

            decimal currentStock = Convert.ToDecimal(prod.stock_quantity ?? 0m);

            // Only stock that a cart actually holds can go back to the shelf
            decimal released = await TakeHeldStockAsync(conn, tx, targetStoreId, (string)prod.id, quantity);
            if (released <= 0m)
            {
                await tx.RollbackAsync();
                return (true, currentStock, "No stock is held for this product, so inventory is unchanged");
            }
            decimal updatedStock = currentStock + released;

            await conn.ExecuteAsync(
                @"UPDATE products 
                  SET stock_quantity = @NewStock, updated_at = NOW() 
                  WHERE id = @Id",
                new { NewStock = updatedStock, Id = (string)prod.id },
                transaction: tx
            );

            if (!string.IsNullOrWhiteSpace(labelUnitId) || !string.IsNullOrWhiteSpace(labelCode))
            {
                await conn.ExecuteAsync(
                    @"UPDATE label_units 
                      SET status = 'InStock' 
                      WHERE (id = @LblId OR code = @LblCode) AND status = 'Reserved'",
                    new { LblId = labelUnitId ?? "", LblCode = labelCode ?? "" },
                    transaction: tx
                );
            }

            await tx.CommitAsync();
            return (true, updatedStock, released < quantity
                ? $"Only {released} was held, so only {released} went back to inventory"
                : "Stock reverted to inventory successfully");
        }
        catch
        {
            await tx.RollbackAsync();
            throw;
        }
    }

    public async Task<bool> ReleaseBucketItemsAsync(List<CartLineItem> items, string? storeId = null)
    {
        if (items == null || items.Count == 0) return true;
        var targetStoreId = !string.IsNullOrWhiteSpace(storeId) ? storeId.Trim() : "store_mum_01";

        using var conn = (NpgsqlConnection)CreateConn();
        await conn.OpenAsync();
        using var tx = await conn.BeginTransactionAsync(IsolationLevel.ReadCommitted);
        try
        {
            foreach (var item in items)
            {
                var pId = !string.IsNullOrWhiteSpace(item.Id) ? item.Id.Trim() : (!string.IsNullOrWhiteSpace(item.ProductId) ? item.ProductId.Trim() : "");
                var pNum = !string.IsNullOrWhiteSpace(item.ProductNumber) ? item.ProductNumber.Trim() : (!string.IsNullOrWhiteSpace(item.Barcode) ? item.Barcode.Trim() : pId);
                var qty = item.Quantity > 0 ? item.Quantity : 1m;

                if (string.IsNullOrWhiteSpace(pId) && string.IsNullOrWhiteSpace(pNum)) continue;

                await ReleaseHeldLineAsync(conn, tx, pId, pNum, qty, targetStoreId, item.LabelUnitId, item.LabelCode);
            }

            await tx.CommitAsync();
            return true;
        }
        catch
        {
            await tx.RollbackAsync();
            throw;
        }
    }

    public async Task<bool> DeleteBucketAsync(string id, bool revertStock = true, string? storeId = null)
    {
        using var conn = (NpgsqlConnection)CreateConn();
        await conn.OpenAsync();
        using var tx = await conn.BeginTransactionAsync(IsolationLevel.ReadCommitted);
        try
        {
            var bucket = await conn.QueryFirstOrDefaultAsync(
                @"SELECT id, cart_data, store_id 
                  FROM staged_buckets 
                  WHERE id = @Id AND record_status = 0 
                  FOR UPDATE",
                new { Id = id },
                transaction: tx
            );

            if (bucket == null)
            {
                await tx.RollbackAsync();
                return false;
            }

            if (revertStock)
            {
                string cartDataJson = Convert.ToString(bucket.cart_data) ?? "{}";
                string bStoreId = Convert.ToString(bucket.store_id) ?? storeId ?? "store_mum_01";
                try
                {
                    using var doc = JsonDocument.Parse(cartDataJson);
                    var itemsElem = doc.RootElement.ValueKind == JsonValueKind.Array
                        ? doc.RootElement
                        : (doc.RootElement.ValueKind == JsonValueKind.Object && doc.RootElement.TryGetProperty("items", out var ie) ? ie : default);
                    if (itemsElem.ValueKind == JsonValueKind.Array)
                    {
                        foreach (var it in itemsElem.EnumerateArray())
                        {
                            var pId = it.TryGetProperty("id", out var idp) ? idp.GetString() : (it.TryGetProperty("productId", out var pidp) ? pidp.GetString() : "");
                            var pNum = it.TryGetProperty("productNumber", out var pnp) ? pnp.GetString() : (it.TryGetProperty("barcode", out var bp) ? bp.GetString() : pId);
                            var qty = it.TryGetProperty("quantity", out var qp) ? qp.GetDecimal() : 1m;
                            var lblId = it.TryGetProperty("labelUnitId", out var lip) ? lip.GetString() : null;
                            var lblCode = it.TryGetProperty("labelCode", out var lcp) ? lcp.GetString() : null;

                            if ((!string.IsNullOrWhiteSpace(pId) || !string.IsNullOrWhiteSpace(pNum)) && qty > 0)
                            {
                                await ReleaseHeldLineAsync(conn, tx, pId ?? "", pNum ?? "", qty, bStoreId, lblId, lblCode);
                            }
                        }
                    }
                }
                catch (Exception ex)
                {
                    Console.WriteLine($"Error reverting stock for bucket {id}: {ex.Message}");
                }
            }

            var rows = await conn.ExecuteAsync("UPDATE staged_buckets SET record_status = 1 WHERE id = @Id", new { Id = id }, transaction: tx);
            await tx.CommitAsync();
            return rows > 0;
        }
        catch
        {
            await tx.RollbackAsync();
            throw;
        }
    }

    // -------------------------------------------------------------
    // Invoices (Atomic with Stock Check & Decrement)
    // -------------------------------------------------------------
    public async Task<IEnumerable<Invoice>> GetInvoicesAsync(string? startDate, string? endDate, string? search, int? paymentMode, string? status = null, string? storeId = null)
    {
        using var conn = CreateConn();
        var sql = "SELECT id as Id, document_number as DocumentNumber, date as Date, customer_id as CustomerId, customer_name as CustomerName, mobile_number as MobileNumber, store_id as StoreId, store_name as StoreName, subtotal as Subtotal, cgst as Cgst, sgst as Sgst, igst as Igst, round_off as RoundOff, amount as Amount, mode_of_payment as ModeOfPayment, is_payment_received as IsPaymentReceived, is_share_receipt_through_sms as IsShareReceiptThroughSms, cancellation_reason as CancellationReason, record_status as RecordStatus, items as ItemsRaw FROM invoices WHERE 1=1";
        var p = new DynamicParameters();

        if (!string.IsNullOrWhiteSpace(storeId))
        {
            sql += " AND store_id = @StoreId";
            p.Add("StoreId", storeId.Trim());
        }

        if (!string.IsNullOrWhiteSpace(status))
        {
            var s = status.Trim().ToLower();
            if (s == "active" || s == "0")
            {
                sql += " AND record_status = 0";
            }
            else if (s == "cancelled" || s == "1")
            {
                sql += " AND record_status = 1";
            }
            // "all" doesn't filter record_status
        }
        else
        {
            // By default show active unless specified
            sql += " AND record_status = 0";
        }

        if (paymentMode.HasValue)
        {
            sql += " AND mode_of_payment = @PaymentMode";
            p.Add("PaymentMode", paymentMode.Value);
        }

        if (!string.IsNullOrWhiteSpace(startDate) && DateTime.TryParse(startDate, out var parsedStart))
        {
            sql += " AND date >= @StartDate";
            p.Add("StartDate", parsedStart.ToUniversalTime());
        }

        if (!string.IsNullOrWhiteSpace(endDate) && DateTime.TryParse(endDate, out var parsedEnd))
        {
            if (parsedEnd.TimeOfDay == TimeSpan.Zero) parsedEnd = parsedEnd.AddDays(1).AddTicks(-1);
            sql += " AND date <= @EndDate";
            p.Add("EndDate", parsedEnd.ToUniversalTime());
        }

        if (!string.IsNullOrWhiteSpace(search))
        {
            sql += " AND (LOWER(document_number) LIKE @Search OR LOWER(COALESCE(customer_name, '')) LIKE @Search OR COALESCE(mobile_number, '') LIKE @Search)";
            p.Add("Search", $"%{search.Trim().ToLower()}%");
        }

        sql += " ORDER BY date DESC";
        var rows = await conn.QueryAsync(sql, p);
        var result = new List<Invoice>();
        foreach (var r in rows)
        {
            var inv = new Invoice
            {
                Id = r.id,
                DocumentNumber = r.documentnumber,
                Date = (DateTime)r.date,
                CustomerId = r.customerid,
                CustomerName = r.customername ?? "Walk-in Customer",
                MobileNumber = r.mobilenumber ?? "",
                StoreId = r.storeid ?? "store_mum_01",
                StoreName = r.storename ?? "DailyMart Express",
                Subtotal = (decimal)r.subtotal,
                Cgst = (decimal)(r.cgst ?? 0),
                Sgst = (decimal)(r.sgst ?? 0),
                Igst = (decimal)(r.igst ?? 0),
                RoundOff = (decimal)(r.roundoff ?? 0),
                Amount = (decimal)r.amount,
                ModeOfPayment = (int)(r.modeofpayment ?? 0),
                IsPaymentReceived = (bool)(r.ispaymentreceived ?? false),
                IsShareReceiptThroughSms = (bool)(r.issharereceiptthroughsms ?? false),
                CancellationReason = r.cancellationreason,
                RecordStatus = (int)(r.recordstatus ?? 0)
            };
            if (r.itemsraw != null)
            {
                try
                {
                    inv.Items = JsonSerializer.Deserialize<List<InvoiceItem>>((string)r.itemsraw.ToString()) ?? new();
                }
                catch { }
            }
            result.Add(inv);
        }
        return result;
    }

    public async Task<InvoiceStatsDto> GetInvoiceStatsAsync(string? storeId = null)
    {
        using var conn = CreateConn();
        var p = new DynamicParameters();
        var sql = @"
            SELECT 
                COUNT(*) as TotalInvoices,
                COUNT(*) FILTER (WHERE record_status = 0) as ActiveInvoices,
                COUNT(*) FILTER (WHERE record_status = 1) as CancelledInvoices,
                COALESCE(SUM(amount) FILTER (WHERE record_status = 0), 0) as TotalSales,
                COALESCE(SUM(amount) FILTER (WHERE record_status = 0 AND mode_of_payment = 0), 0) as CashSales,
                COALESCE(SUM(amount) FILTER (WHERE record_status = 0 AND mode_of_payment = 1), 0) as UpiSales,
                COALESCE(SUM(amount) FILTER (WHERE record_status = 0 AND mode_of_payment = 2), 0) as CardSales,
                COALESCE(SUM(cgst + sgst + igst) FILTER (WHERE record_status = 0), 0) as TotalTax
            FROM invoices
            WHERE 1=1
        ";
        if (!string.IsNullOrWhiteSpace(storeId))
        {
            sql += " AND store_id = @StoreId";
            p.Add("StoreId", storeId.Trim());
        }
        var row = await conn.QueryFirstOrDefaultAsync(sql, p);
        if (row == null) return new InvoiceStatsDto();
        return new InvoiceStatsDto
        {
            TotalInvoices = (int)(row.totalinvoices ?? 0),
            ActiveInvoices = (int)(row.activeinvoices ?? 0),
            CancelledInvoices = (int)(row.cancelledinvoices ?? 0),
            TotalSales = (decimal)(row.totalsales ?? 0),
            CashSales = (decimal)(row.cashsales ?? 0),
            UpiSales = (decimal)(row.upisales ?? 0),
            CardSales = (decimal)(row.cardsales ?? 0),
            TotalTax = (decimal)(row.totaltax ?? 0)
        };
    }

    public async Task<Invoice?> GetInvoiceByIdAsync(string id)
    {
        using var conn = CreateConn();
        var sql = "SELECT id as Id, document_number as DocumentNumber, date as Date, customer_id as CustomerId, customer_name as CustomerName, mobile_number as MobileNumber, store_id as StoreId, store_name as StoreName, subtotal as Subtotal, cgst as Cgst, sgst as Sgst, igst as Igst, round_off as RoundOff, amount as Amount, mode_of_payment as ModeOfPayment, is_payment_received as IsPaymentReceived, is_share_receipt_through_sms as IsShareReceiptThroughSms, cancellation_reason as CancellationReason, record_status as RecordStatus, items as ItemsRaw FROM invoices WHERE id = @Id LIMIT 1";
        var r = await conn.QueryFirstOrDefaultAsync(sql, new { Id = id });
        if (r == null) return null;

        var inv = new Invoice
        {
            Id = r.id,
            DocumentNumber = r.documentnumber,
            Date = (DateTime)r.date,
            CustomerId = r.customerid,
            CustomerName = r.customername ?? "Walk-in Customer",
            MobileNumber = r.mobilenumber ?? "",
            StoreId = r.storeid ?? "store_mum_01",
            StoreName = r.storename ?? "DailyMart Express",
            Subtotal = (decimal)r.subtotal,
            Cgst = (decimal)(r.cgst ?? 0),
            Sgst = (decimal)(r.sgst ?? 0),
            Igst = (decimal)(r.igst ?? 0),
            RoundOff = (decimal)(r.roundoff ?? 0),
            Amount = (decimal)r.amount,
            ModeOfPayment = (int)(r.modeofpayment ?? 0),
            IsPaymentReceived = (bool)(r.ispaymentreceived ?? false),
            IsShareReceiptThroughSms = (bool)(r.issharereceiptthroughsms ?? false),
            CancellationReason = r.cancellationreason,
            RecordStatus = (int)(r.recordstatus ?? 0)
        };
        if (r.itemsraw != null)
        {
            try { inv.Items = JsonSerializer.Deserialize<List<InvoiceItem>>((string)r.itemsraw.ToString()) ?? new(); } catch { }
        }
        inv.Store = await GetStoreProfileAsync(inv.StoreId);
        return inv;
    }

    public async Task<Invoice> CreateInvoiceAsync(CartDto cart, Store? activeStore, string? userId = "user_admin_01")
    {
        if (cart.Items == null || cart.Items.Count == 0)
            throw new InvalidOperationException("Cannot generate invoice for an empty cart.");

        using var conn = (NpgsqlConnection)CreateConn();
        await conn.OpenAsync();
        using var tx = await conn.BeginTransactionAsync(IsolationLevel.ReadCommitted);

        try
        {
            var targetStoreId = !string.IsNullOrWhiteSpace(activeStore?.Id) ? activeStore.Id.Trim() : "store_mum_01";
            var prefix = string.IsNullOrWhiteSpace(activeStore?.InvoicePrefix) ? "INV" : activeStore.InvoicePrefix.Trim();
            
            // 1. Gapless Sequence Allocation with Row Lock
            var fy = GetCurrentFinancialYear();
            var sequence = await AllocateDocumentSequenceAsync(targetStoreId, "INV", fy, tx);
            var documentNumber = $"{prefix}-{fy}-{sequence:D6}";
            var id = $"inv_{DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()}";

            var storeState = (activeStore?.State ?? "Maharashtra").Trim().ToLowerInvariant();
            var customerState = (cart.Customer?.State ?? "Maharashtra").Trim().ToLowerInvariant();
            var isInterState = !string.IsNullOrEmpty(storeState) && !string.IsNullOrEmpty(customerState) && storeState != customerState;

            var invoiceItems = new List<InvoiceItem>();
            var soldLabelIds = new List<string>();
            decimal computedSubtotal = 0m;
            decimal computedCgst = 0m;
            decimal computedSgst = 0m;
            decimal computedIgst = 0m;

            foreach (var item in cart.Items)
            {
                var pId = !string.IsNullOrWhiteSpace(item.Id) ? item.Id.Trim() : (!string.IsNullOrWhiteSpace(item.ProductId) ? item.ProductId.Trim() : "");
                var pNum = !string.IsNullOrWhiteSpace(item.ProductNumber) ? item.ProductNumber.Trim() : (!string.IsNullOrWhiteSpace(item.Barcode) ? item.Barcode.Trim() : pId);
                if (item.Quantity <= 0)
                    throw new InvalidOperationException($"Quantity for '{item.Name ?? pNum}' must be more than zero.");
                var qty = item.Quantity;

                // 2. Lock product row in DB for concurrency safety (SELECT ... FOR UPDATE)
                var prodRow = await conn.QueryFirstOrDefaultAsync(
                    @"SELECT id, product_number, name, cost, tax_percent, unit, stock_quantity 
                      FROM products 
                      WHERE (id = @Id OR product_number = @Id OR id = @PNum OR product_number = @PNum) 
                        AND (store_id = @StoreId OR store_id IS NULL) 
                        AND record_status = 0 
                      FOR UPDATE",
                    new { Id = pId, PNum = pNum, StoreId = targetStoreId },
                    transaction: tx
                );

                if (prodRow == null)
                    throw new InvalidOperationException($"Product '{item.Name ?? pNum}' not found in active store catalog.");

                string actualProdId = (string)prodRow.id;
                string actualProdNum = (string)prodRow.product_number;
                string actualProdName = (string)prodRow.name;
                decimal actualCost = (decimal)prodRow.cost;
                decimal actualTaxPct = (decimal)(prodRow.tax_percent ?? 5m);
                string actualUnit = (string)(prodRow.unit ?? "PCS");
                decimal availableStock = (decimal)(prodRow.stock_quantity ?? 0m);

                // 3. Strict Stock Verification. Stock a cart already holds (recorded by the server when it
                //    was reserved) is used first; the rest must come from the shelf. The client's
                //    IsStockPreDeducted flag is ignored so it can't be used to skip this check.
                decimal heldTake = await TakeHeldStockAsync(conn, tx, targetStoreId, actualProdId, qty);
                decimal fromShelf = qty - heldTake;
                if (availableStock < fromShelf)
                {
                    throw new InsufficientStockException(actualProdName, availableStock + heldTake, qty);
                }
                decimal shelfLeft = fromShelf;

                // 4. Server-side Recalculation (Never trust client rates or totals)
                var lineSubtotal = Math.Round(actualCost * qty, 2);
                decimal lineCgst = 0m, lineSgst = 0m, lineIgst = 0m;

                if (isInterState)
                {
                    lineIgst = Math.Round((lineSubtotal * actualTaxPct) / 100m, 2);
                }
                else
                {
                    lineCgst = Math.Round((lineSubtotal * (actualTaxPct / 2m)) / 100m, 2);
                    lineSgst = Math.Round((lineSubtotal * (actualTaxPct / 2m)) / 100m, 2);
                }

                var lineTotal = lineSubtotal + lineCgst + lineSgst + lineIgst;

                computedSubtotal += lineSubtotal;
                computedCgst += lineCgst;
                computedSgst += lineSgst;
                computedIgst += lineIgst;

                // 5. FEFO Batch Deduction (First-Expired, First-Out)
                var batches = (await conn.QueryAsync(
                    @"SELECT id, batch_no, expiry_date, qty_remaining 
                      FROM stock_batches 
                      WHERE product_id = @ProdId AND store_id = @StoreId AND qty_remaining > 0 
                      ORDER BY expiry_date ASC, created_at ASC 
                      FOR UPDATE",
                    new { ProdId = actualProdId, StoreId = targetStoreId },
                    transaction: tx
                )).ToList();

                decimal qtyNeeded = qty;
                decimal runningStockAfter = Convert.ToDecimal(prodRow.stock_quantity ?? 0m);
                foreach (var b in batches)
                {
                    if (qtyNeeded <= 0) break;
                    string bId = (string)b.id;
                    decimal bRem = (decimal)b.qty_remaining;
                    decimal take = Math.Min(bRem, qtyNeeded);

                    await conn.ExecuteAsync(
                        "UPDATE stock_batches SET qty_remaining = qty_remaining - @Take WHERE id = @BId",
                        new { Take = take, BId = bId },
                        transaction: tx
                    );

                    var shelfPart = Math.Min(take, shelfLeft);
                    shelfLeft -= shelfPart;
                    runningStockAfter = Math.Max(0m, runningStockAfter - shelfPart);

                    string mvtId = $"mvt_{DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()}_{Guid.NewGuid():N}"[..32];
                    await conn.ExecuteAsync(
                        @"INSERT INTO stock_movements (id, product_id, store_id, batch_id, movement_type, qty_delta, qty_after, reference_doc, created_by)
                          VALUES (@Id, @ProdId, @StoreId, @BId, 'SALE', @QtyDelta, @QtyAfter, @RefDoc, @CreatedBy)",
                        new { Id = mvtId, ProdId = actualProdId, StoreId = targetStoreId, BId = bId, QtyDelta = -take, QtyAfter = runningStockAfter, RefDoc = documentNumber, CreatedBy = userId ?? "system" },
                        transaction: tx
                    );

                    qtyNeeded -= take;
                }

                if (qtyNeeded > 0)
                {
                    var shelfPart = Math.Min(qtyNeeded, shelfLeft);
                    shelfLeft -= shelfPart;
                    runningStockAfter = Math.Max(0m, runningStockAfter - shelfPart);

                    string mvtId = $"mvt_{DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()}_{Guid.NewGuid():N}"[..32];
                    await conn.ExecuteAsync(
                        @"INSERT INTO stock_movements (id, product_id, store_id, batch_id, movement_type, qty_delta, qty_after, reference_doc, created_by)
                          VALUES (@Id, @ProdId, @StoreId, NULL, 'SALE', @QtyDelta, @QtyAfter, @RefDoc, @CreatedBy)",
                        new { Id = mvtId, ProdId = actualProdId, StoreId = targetStoreId, QtyDelta = -qtyNeeded, QtyAfter = runningStockAfter, RefDoc = documentNumber, CreatedBy = userId ?? "system" },
                        transaction: tx
                    );
                }

                // 6. Deduct from the shelf only the part a cart didn't already hold
                if (fromShelf > 0m)
                {
                    await conn.ExecuteAsync(
                        @"UPDATE products 
                          SET stock_quantity = GREATEST(0, stock_quantity - @Qty), updated_at = NOW() 
                          WHERE id = @ProdId AND (store_id = @StoreId OR store_id IS NULL)",
                        new { Qty = fromShelf, ProdId = actualProdId, StoreId = targetStoreId },
                        transaction: tx
                    );
                }

                // 6b. Verify Scanned Serialized Label Units Availability
                string? resolvedLabelId = item.LabelUnitId;
                string? resolvedLabelCode = item.LabelCode;
                if (!string.IsNullOrWhiteSpace(item.LabelUnitId) || !string.IsNullOrWhiteSpace(item.LabelCode))
                {
                    var labelRow = await conn.QueryFirstOrDefaultAsync(
                        @"SELECT id, code, status 
                          FROM label_units 
                          WHERE (id = @LblId OR code = @LblCode) 
                          FOR UPDATE",
                        new { LblId = item.LabelUnitId ?? "", LblCode = item.LabelCode ?? "" },
                        transaction: tx
                    );

                    if (labelRow != null)
                    {
                        string lStatus = (string)labelRow.status;
                        string lCode = (string)labelRow.code;
                        if (!lStatus.Equals("InStock", StringComparison.OrdinalIgnoreCase) &&
                            !(heldTake > 0m && lStatus.Equals("Reserved", StringComparison.OrdinalIgnoreCase)))
                        {
                            throw new InvalidOperationException($"Scanned label unit '{lCode}' cannot be sold (current status: '{lStatus}').");
                        }

                        resolvedLabelId = (string)labelRow.id;
                        resolvedLabelCode = lCode;
                        soldLabelIds.Add(resolvedLabelId);
                    }
                }

                invoiceItems.Add(new InvoiceItem
                {
                    ProductId = actualProdId,
                    ProductNumber = actualProdNum,
                    ProductName = actualProdName,
                    Quantity = qty,
                    Unit = actualUnit,
                    Rate = actualCost,
                    TaxPercent = actualTaxPct,
                    Subtotal = lineSubtotal,
                    Cgst = lineCgst,
                    Sgst = lineSgst,
                    Igst = lineIgst,
                    Total = lineTotal,
                    LabelUnitId = resolvedLabelId,
                    LabelCode = resolvedLabelCode
                });
            }

            // 7. Calculate Grand Total with Round-Off
            decimal rawTotal = computedSubtotal + computedCgst + computedSgst + computedIgst;
            decimal finalGrandTotal = Math.Round(rawTotal, 0, MidpointRounding.AwayFromZero);
            decimal roundOff = Math.Round(finalGrandTotal - rawTotal, 2);

            // 8. Customer updates
            string? customerId = cart.Customer?.Id;
            if (!string.IsNullOrWhiteSpace(cart.Customer?.MobileNumber))
            {
                var cleanMobile = new string(cart.Customer.MobileNumber.Where(char.IsDigit).ToArray());
                var custRow = await conn.QueryFirstOrDefaultAsync(
                    "SELECT id FROM customers WHERE mobile_number = @Mobile LIMIT 1",
                    new { Mobile = cleanMobile },
                    transaction: tx
                );

                if (custRow != null)
                {
                    customerId = (string)custRow.id;
                    await conn.ExecuteAsync(
                        "UPDATE customers SET total_visits = total_visits + 1, total_spend = total_spend + @Amt, updated_at = NOW() WHERE id = @Id",
                        new { Amt = finalGrandTotal, Id = customerId },
                        transaction: tx
                    );
                }
                else if (cleanMobile.Length >= 10)
                {
                    customerId = $"cust_{DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()}";
                    await conn.ExecuteAsync(
                        @"INSERT INTO customers (id, name, mobile_number, gst_number, state, country, store_id, total_visits, total_spend)
                          VALUES (@Id, @Name, @Mobile, @Gst, @State, 'India', @StoreId, 1, @Amt)",
                        new {
                            Id = customerId,
                            Name = !string.IsNullOrWhiteSpace(cart.Customer.Name) ? cart.Customer.Name.Trim() : "Walk-in Customer",
                            Mobile = cleanMobile,
                            Gst = cart.Customer.Gstin ?? "",
                            State = cart.Customer.State ?? "Maharashtra",
                            StoreId = targetStoreId,
                            Amt = finalGrandTotal
                        },
                        transaction: tx
                    );
                }
            }

            // 9. Insert Invoice record
            var itemsJson = JsonSerializer.Serialize(invoiceItems);
            var insertSql = @"
                INSERT INTO invoices (
                    id, document_number, date, customer_id, customer_name, mobile_number,
                    store_id, store_name, subtotal, cgst, sgst, igst, round_off, amount,
                    mode_of_payment, is_payment_received, is_share_receipt_through_sms,
                    items, created_id, updated_id
                ) VALUES (
                    @Id, @DocNum, NOW(), @CustomerId, @CustomerName, @MobileNumber,
                    @StoreId, @StoreName, @Subtotal, @Cgst, @Sgst, @Igst, @RoundOff, @Amount,
                    @ModeOfPayment, @IsPaymentReceived, @IsShare,
                    @Items::jsonb, @UserId, @UserId
                ) RETURNING date;
            ";

            var invDate = await conn.ExecuteScalarAsync<DateTime>(insertSql, new {
                Id = id,
                DocNum = documentNumber,
                CustomerId = customerId,
                CustomerName = cart.Customer?.Name ?? "Walk-in Customer",
                MobileNumber = cart.Customer?.MobileNumber ?? "",
                StoreId = targetStoreId,
                StoreName = activeStore?.Name ?? "DailyMart Express",
                Subtotal = computedSubtotal,
                Cgst = computedCgst,
                Sgst = computedSgst,
                Igst = computedIgst,
                RoundOff = roundOff,
                Amount = finalGrandTotal,
                ModeOfPayment = cart.PaymentMode,
                IsPaymentReceived = cart.IsPaymentReceived,
                IsShare = cart.SendWhatsApp,
                Items = itemsJson,
                UserId = userId ?? "user_admin_01"
            }, transaction: tx);

            // 9b. Mark Scanned Serialized Label Units Sold (deferred until invoice exists for FK constraint)
            if (soldLabelIds.Count > 0)
            {
                await conn.ExecuteAsync(
                    "UPDATE label_units SET status = 'Sold', sold_invoice_id = @InvId WHERE id = ANY(@Ids)",
                    new { InvId = id, Ids = soldLabelIds.ToArray() },
                    transaction: tx
                );
            }

            // 10. Audit Log Entry
            string auditId = $"aud_{DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()}_{Guid.NewGuid():N}"[..32];
            await conn.ExecuteAsync(
                @"INSERT INTO audit_log (id, store_id, user_id, action, target_entity, target_id, new_values)
                  VALUES (@Id, @StoreId, @UserId, 'CHECKOUT', 'invoices', @TargetId, @NewVals::jsonb)",
                new { Id = auditId, StoreId = targetStoreId, UserId = userId ?? "system", TargetId = id, NewVals = JsonSerializer.Serialize(new { documentNumber, amount = finalGrandTotal, itemCount = invoiceItems.Count }) },
                transaction: tx
            );

            // 11. WhatsApp Outbox Enqueue if receipt sharing is enabled
            if (cart.SendWhatsApp && !string.IsNullOrWhiteSpace(cart.Customer?.MobileNumber))
            {
                var cleanMobile = new string(cart.Customer.MobileNumber.Where(char.IsDigit).ToArray());
                var receiptText = $"*DailyMart POS Receipt*\nInvoice: {documentNumber}\nDate: {DateTime.Now:dd/MM/yyyy HH:mm}\nAmount: Rs {finalGrandTotal:N2}\nThank you for shopping with us!";
                string outboxId = $"wmsg_{DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()}_{Guid.NewGuid():N}"[..32];
                await conn.ExecuteAsync(
                    @"INSERT INTO whatsapp_outbox (id, store_id, recipient_mobile, invoice_id, message_text, status)
                      VALUES (@Id, @StoreId, @Mobile, @InvId, @Msg, 'PENDING')",
                    new { Id = outboxId, StoreId = targetStoreId, Mobile = cleanMobile, InvId = id, Msg = receiptText },
                    transaction: tx
                );
            }

            await tx.CommitAsync();

            return new Invoice
            {
                Id = id,
                DocumentNumber = documentNumber,
                Date = invDate,
                CustomerId = customerId,
                CustomerName = cart.Customer?.Name ?? "Walk-in Customer",
                MobileNumber = cart.Customer?.MobileNumber ?? "",
                StoreId = targetStoreId,
                StoreName = activeStore?.Name ?? "DailyMart Express",
                Subtotal = computedSubtotal,
                Cgst = computedCgst,
                Sgst = computedSgst,
                Igst = computedIgst,
                RoundOff = roundOff,
                Amount = finalGrandTotal,
                ModeOfPayment = cart.PaymentMode,
                IsPaymentReceived = cart.IsPaymentReceived,
                IsShareReceiptThroughSms = cart.SendWhatsApp,
                Items = invoiceItems
            };
        }
        catch
        {
            await tx.RollbackAsync();
            throw;
        }
    }

    public async Task<Invoice?> CancelInvoiceAsync(string id, string? reason, string? userId = "user_admin_01")
    {
        using var conn = (NpgsqlConnection)CreateConn();
        await conn.OpenAsync();
        using var tx = await conn.BeginTransactionAsync(IsolationLevel.ReadCommitted);
        try
        {
            var invRow = await conn.QueryFirstOrDefaultAsync(
                @"SELECT id, document_number, store_id, items, record_status, amount 
                  FROM invoices 
                  WHERE id = @Id 
                  FOR UPDATE",
                new { Id = id },
                transaction: tx
            );
            if (invRow == null) return null;
            if (invRow.record_status == 1) return await GetInvoiceByIdAsync(id);

            var invStoreId = (string)(invRow.store_id ?? "store_mum_01");
            string docNum = (string)invRow.document_number;

            // 1. Restore stock to batches based on historical movements
            var movements = (await conn.QueryAsync(
                @"SELECT product_id, batch_id, ABS(qty_delta) as quantity 
                  FROM stock_movements 
                  WHERE reference_doc = @DocNum AND movement_type = 'SALE'",
                new { DocNum = docNum },
                transaction: tx
            )).ToList();

            if (movements.Count > 0)
            {
                foreach (var m in movements)
                {
                    string pId = (string)m.product_id;
                    string? bId = m.batch_id != null ? (string)m.batch_id : null;
                    decimal qty = Convert.ToDecimal(m.quantity);

                    if (!string.IsNullOrEmpty(bId))
                    {
                        await conn.ExecuteAsync(
                            "UPDATE stock_batches SET qty_remaining = qty_remaining + @Qty WHERE id = @BId",
                            new { Qty = qty, BId = bId },
                            transaction: tx
                        );
                    }

                    var restoredQtyAfter = await conn.ExecuteScalarAsync<decimal?>(
                        @"UPDATE products 
                          SET stock_quantity = stock_quantity + @Qty, updated_at = NOW() 
                          WHERE id = @PId AND (store_id = @StoreId OR store_id IS NULL)
                          RETURNING stock_quantity",
                        new { Qty = qty, PId = pId, StoreId = invStoreId },
                        transaction: tx
                    ) ?? 0m;

                    string cancelMvtId = $"mvt_{DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()}_{Guid.NewGuid():N}"[..32];
                    await conn.ExecuteAsync(
                        @"INSERT INTO stock_movements (id, product_id, store_id, batch_id, movement_type, qty_delta, qty_after, reference_doc, created_by)
                          VALUES (@Id, @PId, @StoreId, @BId, 'SALE_CANCEL', @QtyDelta, @QtyAfter, @RefDoc, @CreatedBy)",
                        new { Id = cancelMvtId, PId = pId, StoreId = invStoreId, BId = bId, QtyDelta = qty, QtyAfter = restoredQtyAfter, RefDoc = docNum, CreatedBy = userId ?? "system" },
                        transaction: tx
                    );
                }
            }
            else if (invRow.items != null)
            {
                // Fallback for pre-migration invoices
                try
                {
                    var items = JsonSerializer.Deserialize<List<InvoiceItem>>((string)invRow.items.ToString()) ?? new();
                    foreach (var itm in items)
                    {
                        await conn.ExecuteAsync(@"
                            UPDATE products
                            SET stock_quantity = stock_quantity + @Qty, updated_at = NOW()
                            WHERE (id = @Id OR product_number = @Id OR id = @PNum OR product_number = @PNum)
                              AND (store_id = @StoreId OR store_id IS NULL)
                        ", new { Qty = itm.Quantity, Id = itm.ProductId, PNum = itm.ProductNumber, StoreId = invStoreId }, transaction: tx);
                    }
                }
                catch { }
            }

            // 2. Mark invoice cancelled
            await conn.ExecuteAsync(
                "UPDATE invoices SET record_status = 1, cancellation_reason = @Reason, updated_at = NOW() WHERE id = @Id",
                new { Reason = reason ?? "Customer cancellation", Id = id },
                transaction: tx
            );

            // 2b. Restore serialized label units back to InStock
            await conn.ExecuteAsync(
                "UPDATE label_units SET status = 'InStock', sold_invoice_id = NULL WHERE sold_invoice_id = @Id",
                new { Id = id },
                transaction: tx
            );

            // 3. Audit Log Entry
            string cancelAudId = $"aud_{DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()}_{Guid.NewGuid():N}"[..32];
            await conn.ExecuteAsync(
                @"INSERT INTO audit_log (id, store_id, user_id, action, target_entity, target_id, old_values, new_values, reason)
                  VALUES (@Id, @StoreId, @UserId, 'INVOICE_CANCEL', 'invoices', @TargetId, @OldVals::jsonb, @NewVals::jsonb, @Reason)",
                new {
                    Id = cancelAudId,
                    StoreId = invStoreId,
                    UserId = userId ?? "system",
                    TargetId = id,
                    OldVals = JsonSerializer.Serialize(new { status = "Active", amount = (decimal)invRow.amount }),
                    NewVals = JsonSerializer.Serialize(new { status = "Cancelled", reason = reason ?? "Customer cancellation" }),
                    Reason = reason ?? "Customer cancellation"
                },
                transaction: tx
            );

            await tx.CommitAsync();
            return await GetInvoiceByIdAsync(id);
        }
        catch
        {
            await tx.RollbackAsync();
            throw;
        }
    }

    // -------------------------------------------------------------
    // Store Profile & Multi-Store Management
    // -------------------------------------------------------------
    public async Task<IEnumerable<Store>> GetStoresAsync()
    {
        using var conn = CreateConn();
        // Ensure default multi-store outlets exist if database only has 1
        var count = await conn.ExecuteScalarAsync<int>("SELECT COUNT(*) FROM stores WHERE record_status = 0;");
        if (count <= 1)
        {
            var seedSql = @"
                INSERT INTO stores (id, name, long_name, address, mobile_number, phone_number, email, food_license_number, gst_number, country, state, invoice_prefix, receipt_footer_text, paper_size, enable_whatsapp_receipt)
                VALUES 
                ('store_mum_01', 'DailyMart Express (Mumbai)', 'DailyMart Retail Private Limited - Mumbai Central', 'Plot 12, Commercial Hub, MG Road, Mumbai', '+91 98765 43210', '022-28765432', 'mumbai01@dailymart.in', '11522001000123', '27AABCU9603R1ZM', 'India', 'Maharashtra', 'INV-MUM', 'Thank you for shopping at DailyMart Mumbai! No exchange after 7 days.', '80mm', true),
                ('store_pune_02', 'DailyMart Supercenter (Pune)', 'DailyMart Retail Private Limited - Pune West', 'High Street Phoenix, Senapati Bapat Road, Pune', '+91 98230 11223', '020-25678901', 'pune02@dailymart.in', '11522001000124', '27AABCU9603R1ZN', 'India', 'Maharashtra', 'INV-PUN', 'Thank you for shopping at DailyMart Pune! Save paper, get bills on WhatsApp.', '80mm', true),
                ('store_blr_03', 'DailyMart Metro (Bangalore)', 'DailyMart Retail Private Limited - Bengaluru Urban', '100 Feet Rd, HAL 2nd Stage, Indiranagar, Bengaluru', '+91 97401 55667', '080-41234567', 'bangalore03@dailymart.in', '11522001000125', '29AABCU9603R1ZO', 'India', 'Karnataka', 'INV-BLR', 'Thank you for shopping at DailyMart Bangalore! Follow us on Instagram @DailyMartIN', '80mm', true)
                ON CONFLICT (id) DO UPDATE SET
                    name = EXCLUDED.name,
                    long_name = EXCLUDED.long_name,
                    address = EXCLUDED.address,
                    state = EXCLUDED.state,
                    gst_number = EXCLUDED.gst_number;
            ";
            await conn.ExecuteAsync(seedSql);
        }

        var sql = "SELECT id as Id, name as Name, long_name as LongName, address as Address, mobile_number as MobileNumber, phone_number as PhoneNumber, email as Email, food_license_number as FoodLicenseNumber, gst_number as GstNumber, country as Country, state as State, invoice_prefix as InvoicePrefix, receipt_footer_text as ReceiptFooterText, paper_size as PaperSize, COALESCE(label_size, '50x30') as LabelSize, COALESCE(label_brand_name, 'DailyMart') as LabelBrandName, COALESCE(label_printer_offset_x, 0)::int as LabelPrinterOffsetX, COALESCE(label_printer_offset_y, 0)::int as LabelPrinterOffsetY, enable_whatsapp_receipt as EnableWhatsAppReceipt, record_status as RecordStatus FROM stores WHERE record_status = 0 ORDER BY id;";
        return await conn.QueryAsync<Store>(sql);
    }

    public async Task<Store> GetStoreProfileAsync(string? storeId = null)
    {
        using var conn = CreateConn();
        const string storeCols = "id as Id, name as Name, long_name as LongName, address as Address, mobile_number as MobileNumber, phone_number as PhoneNumber, email as Email, food_license_number as FoodLicenseNumber, gst_number as GstNumber, country as Country, state as State, invoice_prefix as InvoicePrefix, receipt_footer_text as ReceiptFooterText, paper_size as PaperSize, COALESCE(label_size, '50x30') as LabelSize, COALESCE(label_brand_name, 'DailyMart') as LabelBrandName, COALESCE(label_printer_offset_x, 0)::int as LabelPrinterOffsetX, COALESCE(label_printer_offset_y, 0)::int as LabelPrinterOffsetY, enable_whatsapp_receipt as EnableWhatsAppReceipt, record_status as RecordStatus";
        var sql = string.IsNullOrEmpty(storeId)
            ? $"SELECT {storeCols} FROM stores WHERE record_status = 0 ORDER BY id LIMIT 1"
            : $"SELECT {storeCols} FROM stores WHERE id = @StoreId LIMIT 1";
        
        var store = await conn.QueryFirstOrDefaultAsync<Store>(sql, new { StoreId = storeId });
        if (store != null) return store;

        // If specific store was queried and not found, fallback to first active store
        if (!string.IsNullOrEmpty(storeId))
        {
            var fallback = await conn.QueryFirstOrDefaultAsync<Store>($"SELECT {storeCols} FROM stores WHERE record_status = 0 ORDER BY id LIMIT 1");
            if (fallback != null) return fallback;
        }

        return new Store
        {
            Id = "store_mum_01",
            Name = "DailyMart Express (Mumbai)",
            LongName = "DailyMart Retail Private Limited - Mumbai Central",
            Address = "Plot 12, Commercial Hub, MG Road, Mumbai, Maharashtra 400001",
            MobileNumber = "+91 98765 43210",
            Email = "mumbai01@dailymart.in",
            GstNumber = "27AABCU9603R1ZM",
            State = "Maharashtra",
            PaperSize = "80mm",
            LabelSize = "50x30",
            LabelBrandName = "DailyMart"
        };
    }

    public async Task<Store> CreateStoreAsync(Store s)
    {
        using var conn = CreateConn();
        if (string.IsNullOrEmpty(s.Id)) s.Id = $"store_{DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()}";
        var sql = @"
            INSERT INTO stores (id, name, long_name, address, mobile_number, phone_number, email, food_license_number, gst_number, country, state, invoice_prefix, receipt_footer_text, paper_size, label_size, label_brand_name, label_printer_offset_x, label_printer_offset_y, enable_whatsapp_receipt, record_status)
            VALUES (@Id, @Name, @LongName, @Address, @MobileNumber, @PhoneNumber, @Email, @FoodLicenseNumber, @GstNumber, COALESCE(@Country, 'India'), @State, COALESCE(@InvoicePrefix, 'INV'), @ReceiptFooterText, COALESCE(@PaperSize, '80mm'), COALESCE(@LabelSize, '50x30'), COALESCE(@LabelBrandName, 'DailyMart'), @LabelPrinterOffsetX, @LabelPrinterOffsetY, @EnableWhatsAppReceipt, 0)
            ON CONFLICT (id) DO UPDATE SET
                name = EXCLUDED.name,
                long_name = EXCLUDED.long_name,
                address = EXCLUDED.address,
                mobile_number = EXCLUDED.mobile_number,
                phone_number = EXCLUDED.phone_number,
                email = EXCLUDED.email,
                food_license_number = EXCLUDED.food_license_number,
                gst_number = EXCLUDED.gst_number,
                country = EXCLUDED.country,
                state = EXCLUDED.state,
                invoice_prefix = EXCLUDED.invoice_prefix,
                receipt_footer_text = EXCLUDED.receipt_footer_text,
                paper_size = EXCLUDED.paper_size,
                label_size = EXCLUDED.label_size,
                label_brand_name = EXCLUDED.label_brand_name,
                label_printer_offset_x = EXCLUDED.label_printer_offset_x,
                label_printer_offset_y = EXCLUDED.label_printer_offset_y,
                enable_whatsapp_receipt = EXCLUDED.enable_whatsapp_receipt,
                updated_at = NOW()
            RETURNING id as Id, name as Name, long_name as LongName, address as Address, mobile_number as MobileNumber, phone_number as PhoneNumber, email as Email, food_license_number as FoodLicenseNumber, gst_number as GstNumber, country as Country, state as State, invoice_prefix as InvoicePrefix, receipt_footer_text as ReceiptFooterText, paper_size as PaperSize, COALESCE(label_size, '50x30') as LabelSize, COALESCE(label_brand_name, 'DailyMart') as LabelBrandName, COALESCE(label_printer_offset_x, 0)::int as LabelPrinterOffsetX, COALESCE(label_printer_offset_y, 0)::int as LabelPrinterOffsetY, enable_whatsapp_receipt as EnableWhatsAppReceipt, record_status as RecordStatus;
        ";
        var created = await conn.QuerySingleAsync<Store>(sql, s);

        // Seed initial product catalog for this brand-new store outlet with zero stock
        try
        {
            var seedSql = @"
                INSERT INTO products (id, product_number, name, cost, unit, ingredients, notes, is_exp_date, days, category_id, tax_rate_id, tax_percent, stock_quantity, store_id, record_status)
                SELECT 
                    'prd_' || SUBSTRING(REPLACE(@StoreId, '-', '_') FROM 7) || '_' || SUBSTRING(id FROM 5),
                    product_number,
                    name,
                    cost,
                    unit,
                    ingredients,
                    notes,
                    is_exp_date,
                    days,
                    category_id,
                    tax_rate_id,
                    tax_percent,
                    0,
                    @StoreId,
                    0
                FROM products
                WHERE store_id = 'store_mum_01' AND record_status = 0
                ON CONFLICT (product_number, store_id) DO NOTHING;
            ";
            await conn.ExecuteAsync(seedSql, new { StoreId = created.Id });
        }
        catch { }

        return created;
    }

    public async Task<Store> UpdateStoreProfileAsync(Store s)
    {
        using var conn = CreateConn();
        var targetId = string.IsNullOrEmpty(s.Id) ? "store_mum_01" : s.Id;
        var sql = @"
            UPDATE stores
            SET name = COALESCE(@Name, name),
                long_name = COALESCE(@LongName, long_name),
                address = COALESCE(@Address, address),
                mobile_number = COALESCE(@MobileNumber, mobile_number),
                phone_number = COALESCE(@PhoneNumber, phone_number),
                email = COALESCE(@Email, email),
                gst_number = COALESCE(@GstNumber, gst_number),
                food_license_number = COALESCE(@FoodLicenseNumber, food_license_number),
                country = COALESCE(@Country, country),
                state = COALESCE(@State, state),
                invoice_prefix = COALESCE(@InvoicePrefix, invoice_prefix),
                receipt_footer_text = COALESCE(@ReceiptFooterText, receipt_footer_text),
                paper_size = COALESCE(@PaperSize, paper_size),
                label_size = COALESCE(NULLIF(@LabelSize, ''), label_size),
                label_brand_name = COALESCE(NULLIF(@LabelBrandName, ''), label_brand_name),
                label_printer_offset_x = @LabelPrinterOffsetX,
                label_printer_offset_y = @LabelPrinterOffsetY,
                enable_whatsapp_receipt = @EnableWhatsAppReceipt,
                updated_at = NOW()
            WHERE id = @Id
            RETURNING id as Id, name as Name, long_name as LongName, address as Address, mobile_number as MobileNumber, phone_number as PhoneNumber, email as Email, food_license_number as FoodLicenseNumber, gst_number as GstNumber, country as Country, state as State, invoice_prefix as InvoicePrefix, receipt_footer_text as ReceiptFooterText, paper_size as PaperSize, COALESCE(label_size, '50x30') as LabelSize, COALESCE(label_brand_name, 'DailyMart') as LabelBrandName, COALESCE(label_printer_offset_x, 0)::int as LabelPrinterOffsetX, COALESCE(label_printer_offset_y, 0)::int as LabelPrinterOffsetY, enable_whatsapp_receipt as EnableWhatsAppReceipt, record_status as RecordStatus;
        ";
        return await conn.QuerySingleAsync<Store>(sql, new {
            s.Name,
            s.LongName,
            s.Address,
            s.MobileNumber,
            s.PhoneNumber,
            s.Email,
            s.GstNumber,
            s.FoodLicenseNumber,
            s.Country,
            s.State,
            s.InvoicePrefix,
            s.ReceiptFooterText,
            s.PaperSize,
            s.LabelSize,
            s.LabelBrandName,
            s.LabelPrinterOffsetX,
            s.LabelPrinterOffsetY,
            s.EnableWhatsAppReceipt,
            Id = targetId
        });
    }

    // -------------------------------------------------------------
    // Vendors
    // -------------------------------------------------------------
    public async Task<IEnumerable<Vendor>> GetVendorsAsync(string? search)
    {
        using var conn = CreateConn();
        var sql = "SELECT id as Id, vendor_code as VendorCode, name as Name, address as Address, city as City, pin as Pin, email as Email, mobile_number as MobileNumber, note as Note, record_status as RecordStatus FROM vendors WHERE record_status = 0";
        var p = new DynamicParameters();
        if (!string.IsNullOrWhiteSpace(search))
        {
            sql += " AND (LOWER(name) LIKE @Search OR LOWER(vendor_code) LIKE @Search OR LOWER(city) LIKE @Search)";
            p.Add("Search", $"%{search.Trim().ToLower()}%");
        }
        sql += " ORDER BY vendor_code ASC, name ASC";
        return await conn.QueryAsync<Vendor>(sql, p);
    }

    public async Task<Vendor?> GetVendorByIdAsync(string id)
    {
        using var conn = CreateConn();
        var sql = "SELECT id as Id, vendor_code as VendorCode, name as Name, address as Address, city as City, pin as Pin, email as Email, mobile_number as MobileNumber, note as Note, record_status as RecordStatus FROM vendors WHERE (id = @Id OR vendor_code = @Id) AND record_status = 0";
        return await conn.QueryFirstOrDefaultAsync<Vendor>(sql, new { Id = id });
    }

    public async Task<object> GetVendorStatsAsync()
    {
        using var conn = CreateConn();
        var sql = @"
            SELECT 
                COUNT(*) as totalvendors,
                COUNT(DISTINCT city) FILTER (WHERE city IS NOT NULL AND city != '') as totalcities
            FROM vendors 
            WHERE record_status = 0;
        ";
        var row = await conn.QueryFirstOrDefaultAsync(sql);
        int totalVendors = row != null ? (int)(row.totalvendors ?? 0) : 0;
        int totalCities = row != null ? (int)(row.totalcities ?? 0) : 0;

        int totalPOs = await conn.ExecuteScalarAsync<int>("SELECT COUNT(*) FROM purchase_orders WHERE record_status = 0");
        int totalInwards = await conn.ExecuteScalarAsync<int>("SELECT COUNT(*) FROM material_inward WHERE record_status = 0");

        return new
        {
            TotalVendors = totalVendors,
            TotalCities = totalCities,
            TotalPurchaseOrders = totalPOs,
            TotalInwards = totalInwards
        };
    }

    public async Task<Vendor> CreateVendorAsync(Vendor v)
    {
        var id = $"vnd_{DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()}";
        using var conn = CreateConn();
        var maxCodeNum = await conn.ExecuteScalarAsync<int>("SELECT COALESCE(MAX(NULLIF(regexp_replace(vendor_code, '\\D', '', 'g'), '')::int), 100) FROM vendors");
        var code = string.IsNullOrWhiteSpace(v.VendorCode) ? $"VND-{maxCodeNum + 1}" : v.VendorCode.Trim();

        var sql = @"
            INSERT INTO vendors (id, vendor_code, name, address, city, pin, email, mobile_number, note)
            VALUES (@Id, @Code, @Name, @Address, @City, @Pin, @Email, @Mobile, @Note)
            RETURNING id as Id, vendor_code as VendorCode, name as Name, address as Address, city as City, pin as Pin, email as Email, mobile_number as MobileNumber, note as Note, record_status as RecordStatus;
        ";
        return await conn.QuerySingleAsync<Vendor>(sql, new {
            Id = id,
            Code = code,
            v.Name,
            Address = v.Address ?? "",
            City = v.City ?? "",
            Pin = v.Pin ?? "",
            Email = v.Email ?? "",
            Mobile = v.MobileNumber ?? "",
            Note = v.Note ?? ""
        });
    }

    public async Task<Vendor?> UpdateVendorAsync(string id, Vendor v)
    {
        using var conn = CreateConn();
        var sql = @"
            UPDATE vendors
            SET name = COALESCE(@Name, name),
                address = COALESCE(@Address, address),
                city = COALESCE(@City, city),
                pin = COALESCE(@Pin, pin),
                email = COALESCE(@Email, email),
                mobile_number = COALESCE(@MobileNumber, mobile_number),
                note = COALESCE(@Note, note),
                updated_at = NOW()
            WHERE (id = @Id OR vendor_code = @Id) AND record_status = 0
            RETURNING id as Id, vendor_code as VendorCode, name as Name, address as Address, city as City, pin as Pin, email as Email, mobile_number as MobileNumber, note as Note, record_status as RecordStatus;
        ";
        return await conn.QueryFirstOrDefaultAsync<Vendor>(sql, new {
            Id = id,
            v.Name,
            v.Address,
            v.City,
            v.Pin,
            v.Email,
            v.MobileNumber,
            v.Note
        });
    }

    public async Task<bool> DeleteVendorAsync(string id)
    {
        using var conn = CreateConn();
        var rows = await conn.ExecuteAsync("UPDATE vendors SET record_status = 1, updated_at = NOW() WHERE (id = @Id OR vendor_code = @Id) AND record_status = 0", new { Id = id });
        return rows > 0;
    }

    // -------------------------------------------------------------
    // Purchase Orders
    // -------------------------------------------------------------
    public async Task<IEnumerable<dynamic>> GetPurchaseOrdersAsync(string? status = null, string? vendorId = null, string? search = null, string? excludeStatus = null, string? storeId = null)
    {
        using var conn = CreateConn();
        var sql = @"SELECT id as ""Id"", document_number as ""DocumentNumber"", vendor_id as ""VendorId"", 
                           vendor_name as ""VendorName"", store_id as ""StoreId"", date as ""Date"", status as ""Status"", 
                           total_amount as ""TotalAmount"", items as ""Items"", created_at as ""CreatedAt"" 
                    FROM purchase_orders 
                    WHERE record_status = 0";
        var p = new DynamicParameters();

        if (!string.IsNullOrWhiteSpace(storeId))
        {
            sql += " AND store_id = @StoreId";
            p.Add("StoreId", storeId.Trim());
        }

        if (!string.IsNullOrWhiteSpace(status) && status != "All")
        {
            sql += " AND LOWER(status) = LOWER(@Status)";
            p.Add("Status", status.Trim());
        }

        if (!string.IsNullOrWhiteSpace(excludeStatus))
        {
            sql += " AND LOWER(status) != LOWER(@ExcludeStatus)";
            p.Add("ExcludeStatus", excludeStatus.Trim());
        }

        if (!string.IsNullOrWhiteSpace(vendorId))
        {
            sql += " AND vendor_id = @VendorId";
            p.Add("VendorId", vendorId.Trim());
        }

        if (!string.IsNullOrWhiteSpace(search))
        {
            sql += @" AND (LOWER(document_number) LIKE @Search 
                        OR LOWER(vendor_name) LIKE @Search 
                        OR LOWER(items::text) LIKE @Search)";
            p.Add("Search", $"%{search.Trim().ToLower()}%");
        }

        sql += " ORDER BY date DESC, created_at DESC";
        return await conn.QueryAsync(sql, p);
    }

    public async Task<dynamic?> GetPurchaseOrderByIdAsync(string id)
    {
        using var conn = CreateConn();
        var sql = @"SELECT id as ""Id"", document_number as ""DocumentNumber"", vendor_id as ""VendorId"", 
                           vendor_name as ""VendorName"", store_id as ""StoreId"", date as ""Date"", status as ""Status"", 
                           total_amount as ""TotalAmount"", items as ""Items"", created_at as ""CreatedAt"" 
                    FROM purchase_orders 
                    WHERE (id = @Id OR document_number = @Id) AND record_status = 0";
        return await conn.QueryFirstOrDefaultAsync(sql, new { Id = id });
    }

    public async Task<object> GetPurchaseOrderStatsAsync(string? storeId = null)
    {
        using var conn = CreateConn();
        var p = new DynamicParameters();
        var sql = @"
            SELECT 
                COUNT(*) as totalorders,
                COUNT(CASE WHEN status IN ('Sent', 'Pending') THEN 1 END) as pendingorders,
                COUNT(CASE WHEN status = 'Received' THEN 1 END) as receivedorders,
                COALESCE(SUM(total_amount), 0) as totalspend
            FROM purchase_orders 
            WHERE record_status = 0
        ";
        if (!string.IsNullOrWhiteSpace(storeId))
        {
            sql += " AND store_id = @StoreId";
            p.Add("StoreId", storeId.Trim());
        }
        var row = await conn.QueryFirstOrDefaultAsync(sql, p);
        int totalOrders = row != null ? (int)(row.totalorders ?? 0) : 0;
        int pendingOrders = row != null ? (int)(row.pendingorders ?? 0) : 0;
        int receivedOrders = row != null ? (int)(row.receivedorders ?? 0) : 0;
        decimal totalSpend = row != null ? (decimal)(row.totalspend ?? 0) : 0m;

        return new
        {
            TotalOrders = totalOrders,
            PendingOrders = pendingOrders,
            ReceivedOrders = receivedOrders,
            TotalSpend = totalSpend
        };
    }

    public async Task<dynamic> CreatePurchaseOrderAsync(JsonElement data, string? storeId = null)
    {
        var id = $"po_{DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()}";
        
        using var conn = (NpgsqlConnection)CreateConn();
        await conn.OpenAsync();
        using var tx = await conn.BeginTransactionAsync();

        try
        {
            var requestedStoreId = GetJsonString(data, "storeId", "StoreId");
            var targetStoreId = !string.IsNullOrWhiteSpace(storeId)
                ? storeId.Trim()
                : (!string.IsNullOrWhiteSpace(requestedStoreId) ? requestedStoreId.Trim() : "store_mum_01");

            var fy = GetCurrentFinancialYear();
            var seq = await AllocateDocumentSequenceAsync(targetStoreId, "PO", fy, tx);
            var docNum = $"PO-{fy}-{seq:D6}";

            var vendorId = GetJsonString(data, "vendorId", "VendorId") ?? "vnd_01";
            var vendorName = GetJsonString(data, "vendorName", "VendorName");
            if (string.IsNullOrWhiteSpace(vendorName))
            {
                var vRow = await conn.QueryFirstOrDefaultAsync<string>(
                    "SELECT name FROM vendors WHERE id = @Id", new { Id = vendorId }, transaction: tx);
                vendorName = vRow ?? "Supplier";
            }

            decimal totalAmount = GetJsonDecimal(data, "totalAmount", "TotalAmount");
            var hasItems = TryGetJsonProperty(data, out var itms, "items", "Items") && itms.ValueKind == JsonValueKind.Array;
            var itemsJson = hasItems ? itms.GetRawText() : "[]";

            if (totalAmount <= 0 && hasItems)
            {
                foreach (var itm in itms.EnumerateArray())
                {
                    var q = GetJsonDecimal(itm, "quantity", "orderedQty", "qty");
                    var r = GetJsonDecimal(itm, "rate", "cost", "costPrice", "unitCost");
                    totalAmount += q * r;
                }
            }

            var sql = @"
                INSERT INTO purchase_orders (id, document_number, vendor_id, vendor_name, store_id, status, total_amount, items)
                VALUES (@Id, @DocNum, @VendorId, @VendorName, @StoreId, 'Sent', @Total, @Items::jsonb)
                RETURNING id as ""Id"", document_number as ""DocumentNumber"", vendor_id as ""VendorId"", 
                          vendor_name as ""VendorName"", store_id as ""StoreId"", date as ""Date"", status as ""Status"", 
                          total_amount as ""TotalAmount"", items as ""Items"";
            ";
            var result = await conn.QuerySingleAsync(sql, new {
                Id = id,
                DocNum = docNum,
                VendorId = vendorId,
                VendorName = vendorName,
                StoreId = targetStoreId,
                Total = totalAmount,
                Items = itemsJson
            }, transaction: tx);

            await tx.CommitAsync();
            return result;
        }
        catch
        {
            await tx.RollbackAsync();
            throw;
        }
    }

    public async Task<dynamic?> UpdatePurchaseOrderStatusAsync(string id, string status)
    {
        using var conn = CreateConn();
        var sql = @"
            UPDATE purchase_orders
            SET status = @Status, updated_at = NOW()
            WHERE (id = @Id OR document_number = @Id) AND record_status = 0
            RETURNING id as ""Id"", document_number as ""DocumentNumber"", vendor_id as ""VendorId"", 
                      vendor_name as ""VendorName"", date as ""Date"", status as ""Status"", 
                      total_amount as ""TotalAmount"", items as ""Items"";
        ";
        return await conn.QueryFirstOrDefaultAsync(sql, new { Id = id, Status = status });
    }

    // -------------------------------------------------------------
    // Material Inward
    // -------------------------------------------------------------
    // Paged in SQL so the history covers every docket, not just the newest page the client happened to load
    public async Task<(IEnumerable<dynamic> Items, int Total)> GetMaterialInwardPageAsync(
        string? storeId, string? search, int page, int pageSize)
    {
        using var conn = CreateConn();
        var where = "WHERE record_status = 0";
        var p = new DynamicParameters();
        if (!string.IsNullOrWhiteSpace(storeId))
        {
            where += " AND store_id = @StoreId";
            p.Add("StoreId", storeId.Trim());
        }
        if (!string.IsNullOrWhiteSpace(search))
        {
            // '!' escapes LIKE wildcards so a typed % or _ matches literally
            where += @" AND (id ILIKE @Search ESCAPE '!' OR vendor_name ILIKE @Search ESCAPE '!'
                        OR COALESCE(purchase_order_id, '') ILIKE @Search ESCAPE '!')";
            var escaped = search.Trim().Replace("!", "!!").Replace("%", "!%").Replace("_", "!_");
            p.Add("Search", $"%{escaped}%");
        }

        var size = Math.Clamp(pageSize, 1, 200);
        p.Add("Limit", size);
        p.Add("Offset", (Math.Max(1, page) - 1) * size);

        var total = await conn.ExecuteScalarAsync<int>($"SELECT COUNT(*) FROM material_inward {where}", p);
        var items = await conn.QueryAsync($@"SELECT id as ""Id"", purchase_order_id as ""PurchaseOrderId"", vendor_id as ""VendorId"",
                           vendor_name as ""VendorName"", store_id as ""StoreId"", store_name as ""StoreName"", date as ""Date"", is_po_available as ""IsPoAvailable"",
                           items as ""Items"", created_at as ""CreatedAt""
                    FROM material_inward {where}
                    ORDER BY date DESC NULLS LAST, created_at DESC NULLS LAST
                    LIMIT @Limit OFFSET @Offset", p);
        return (items, total);
    }

    public async Task<dynamic?> GetMaterialInwardByIdAsync(string id)
    {
        using var conn = CreateConn();
        var sql = @"SELECT id as ""Id"", purchase_order_id as ""PurchaseOrderId"", vendor_id as ""VendorId"", 
                           vendor_name as ""VendorName"", store_id as ""StoreId"", store_name as ""StoreName"", date as ""Date"", is_po_available as ""IsPoAvailable"", 
                           items as ""Items"", created_at as ""CreatedAt"" 
                    FROM material_inward 
                    WHERE id = @Id AND record_status = 0";
        return await conn.QueryFirstOrDefaultAsync(sql, new { Id = id });
    }

    public async Task<object> GetMaterialInwardStatsAsync(string? storeId = null)
    {
        using var conn = CreateConn();
        var p = new DynamicParameters();
        var sql = @"
            SELECT 
                COUNT(*) as totalinwards,
                COUNT(CASE WHEN date::date = CURRENT_DATE THEN 1 END) as todayinwards,
                COUNT(DISTINCT vendor_id) as activevendors,
                COUNT(CASE WHEN is_po_available = true THEN 1 END) as poinwards
            FROM material_inward 
            WHERE record_status = 0
        ";
        if (!string.IsNullOrWhiteSpace(storeId))
        {
            sql += " AND store_id = @StoreId";
            p.Add("StoreId", storeId.Trim());
        }
        var row = await conn.QueryFirstOrDefaultAsync(sql, p);
        int totalInwards = row != null ? (int)(row.totalinwards ?? 0) : 0;
        int todayInwards = row != null ? (int)(row.todayinwards ?? 0) : 0;
        int activeVendors = row != null ? (int)(row.activevendors ?? 0) : 0;
        int poInwards = row != null ? (int)(row.poinwards ?? 0) : 0;

        return new
        {
            TotalInwards = totalInwards,
            TodayInwards = todayInwards,
            ActiveVendors = activeVendors,
            PoInwards = poInwards
        };
    }

    public async Task<dynamic> CreateMaterialInwardAsync(JsonElement data, string? storeId = null, string? userId = "user_admin_01")
    {
        var id = $"inw_{DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()}";
        using var conn = (NpgsqlConnection)CreateConn();
        await conn.OpenAsync();
        using var tx = await conn.BeginTransactionAsync();

        try
        {
            var targetStoreId = !string.IsNullOrWhiteSpace(storeId)
                ? storeId.Trim()
                : (GetJsonString(data, "storeId", "StoreId") ?? "store_mum_01");
            if (string.IsNullOrWhiteSpace(targetStoreId)) targetStoreId = "store_mum_01";

            var fy = GetCurrentFinancialYear();
            var grnSeq = await AllocateDocumentSequenceAsync(targetStoreId, "GRN", fy, tx);
            var grnDocNumber = $"GRN-{fy}-{grnSeq:D6}";

            var storeName = GetJsonString(data, "storeName", "StoreName");
            if (string.IsNullOrWhiteSpace(storeName))
            {
                storeName = await conn.QueryFirstOrDefaultAsync<string>(
                    "SELECT name FROM stores WHERE id = @Id", new { Id = targetStoreId }, transaction: tx) ?? "DailyMart Store";
            }

            var vendorId = GetJsonString(data, "vendorId", "VendorId") ?? "vnd_01";
            var vendorName = GetJsonString(data, "vendorName", "VendorName");
            if (string.IsNullOrWhiteSpace(vendorName))
            {
                var vRow = await conn.QueryFirstOrDefaultAsync<string>(
                    "SELECT name FROM vendors WHERE id = @Id", new { Id = vendorId }, transaction: tx);
                vendorName = vRow ?? "Supplier";
            }

            var poId = GetJsonString(data, "purchaseOrderId", "PurchaseOrderId", "poId");
            bool isPo = false;
            foreach (var prop in data.EnumerateObject())
            {
                if (string.Equals(prop.Name, "isPoAvailable", StringComparison.OrdinalIgnoreCase))
                {
                    if (prop.Value.ValueKind == JsonValueKind.True || prop.Value.ValueKind == JsonValueKind.False)
                        isPo = prop.Value.GetBoolean();
                    break;
                }
            }

            // 1. If PO is specified, validate and update it
            if (!string.IsNullOrWhiteSpace(poId))
            {
                var poStatus = await conn.QueryFirstOrDefaultAsync<string>(
                    "SELECT status FROM purchase_orders WHERE id = @PoId AND record_status = 0",
                    new { PoId = poId }, transaction: tx);

                if (poStatus == null)
                {
                    throw new InvalidOperationException($"Purchase Order '{poId}' was not found.");
                }

                if (!poStatus.Equals("Sent", StringComparison.OrdinalIgnoreCase))
                {
                    throw new InvalidOperationException($"Cannot receive Purchase Order '{poId}' because its status is '{poStatus}'. Only 'Sent' purchase orders can be inwarded.");
                }

                await conn.ExecuteAsync(@"
                    UPDATE purchase_orders
                    SET status = 'Received', updated_at = NOW()
                    WHERE id = @PoId
                ", new { PoId = poId }, transaction: tx);
            }

            JsonElement itemsArray = default;
            bool hasItems = false;
            foreach (var prop in data.EnumerateObject())
            {
                if (string.Equals(prop.Name, "items", StringComparison.OrdinalIgnoreCase) && prop.Value.ValueKind == JsonValueKind.Array)
                {
                    itemsArray = prop.Value;
                    hasItems = true;
                    break;
                }
            }

            var itemsJson = hasItems ? itemsArray.GetRawText() : "[]";

            // 2. Insert Parent material_inward record FIRST so FK constraints on child tables (label_units, stock_batches) succeed
            var sql = @"
                INSERT INTO material_inward (id, purchase_order_id, vendor_id, vendor_name, store_id, store_name, is_po_available, items)
                VALUES (@Id, @PoId, @VendorId, @VendorName, @StoreId, @StoreName, @IsPo, @Items::jsonb)
                RETURNING id as ""Id"", purchase_order_id as ""PurchaseOrderId"", vendor_id as ""VendorId"", 
                          vendor_name as ""VendorName"", store_id as ""StoreId"", store_name as ""StoreName"", date as ""Date"", is_po_available as ""IsPoAvailable"", 
                          items as ""Items"";
            ";
            var res = await conn.QuerySingleAsync(sql, new {
                Id = id,
                PoId = poId,
                VendorId = vendorId,
                VendorName = vendorName,
                StoreId = targetStoreId,
                StoreName = storeName,
                IsPo = isPo,
                Items = itemsJson
            }, transaction: tx);

            // 3. Process inward items, batches, stock movements, and serialized label units
            if (hasItems)
            {
                int itemIdx = 1;
                foreach (var itm in itemsArray.EnumerateArray())
                {
                    var prodId = GetJsonString(itm, "productId", "id") ?? "";
                    var barcode = GetJsonString(itm, "barcode", "productNumber") ?? "";
                    var prodNumber = GetJsonString(itm, "productNumber", "barcode") ?? "";
                    var prodName = GetJsonString(itm, "productName", "name") ?? "";
                    var batchNo = GetJsonString(itm, "batchNo", "batchBarcode") ?? $"BAT-{DateTime.UtcNow:yyyyMMdd}-{grnSeq:D4}-{itemIdx}";
                    var expDateStr = GetJsonString(itm, "expiryDate", "expDate");
                    decimal receivedQty = GetJsonDecimal(itm, "receivedQty", "quantity", "orderedQty");
                    decimal costPrice = GetJsonDecimal(itm, "rate", "cost", "unitCost");

                    if (receivedQty > 0)
                    {
                        // 1. Resolve product from DB
                        var prodRow = await conn.QueryFirstOrDefaultAsync(
                            @"SELECT id, product_number, name, cost, days, is_exp_date 
                              FROM products 
                              WHERE (id = @Id OR product_number = @Id OR id = @Bc OR product_number = @Bc OR id = @Pn OR product_number = @Pn OR (name = @Nm AND @Nm <> ''))
                                AND (store_id = @StoreId OR store_id IS NULL) 
                              LIMIT 1",
                            new { Id = prodId, Bc = barcode, Pn = prodNumber, Nm = prodName, StoreId = targetStoreId },
                            transaction: tx
                        );

                        if (prodRow == null)
                        {
                            prodRow = await conn.QueryFirstOrDefaultAsync(
                                @"SELECT id, product_number, name, cost, days, is_exp_date 
                                  FROM products 
                                  WHERE (id = @Id OR product_number = @Id OR id = @Bc OR product_number = @Bc OR id = @Pn OR product_number = @Pn OR (name = @Nm AND @Nm <> ''))
                                  LIMIT 1",
                                new { Id = prodId, Bc = barcode, Pn = prodNumber, Nm = prodName },
                                transaction: tx
                            );
                        }

                        if (prodRow == null)
                        {
                            throw new InvalidOperationException($"Product '{prodName}' (ID: '{prodId}') was not found in catalog. Please ensure product exists before inwarding.");
                        }

                        string resolvedProdId = prodId;
                        int days = 90;
                        if (prodRow != null)
                        {
                            resolvedProdId = (string)prodRow.id;
                            if (prodRow.days != null)
                            {
                                days = Convert.ToInt32(prodRow.days);
                            }
                            if (costPrice <= 0 && prodRow.cost != null)
                            {
                                costPrice = Convert.ToDecimal(prodRow.cost);
                            }
                        }

                        string actualProdNum = !string.IsNullOrWhiteSpace(prodNumber) ? prodNumber : resolvedProdId;
                        if (prodRow != null)
                        {
                            string? rowProdNum = Convert.ToString(prodRow.product_number);
                            if (!string.IsNullOrWhiteSpace(rowProdNum))
                            {
                                actualProdNum = rowProdNum;
                            }
                        }

                        DateTime expiryDate = DateTime.UtcNow.Date.AddDays(days);
                        if (!string.IsNullOrWhiteSpace(expDateStr) && DateTime.TryParse(expDateStr, out var parsedExp))
                        {
                            expiryDate = DateTime.SpecifyKind(parsedExp.Date, DateTimeKind.Utc);
                        }

                        if (expiryDate < DateTime.UtcNow.Date)
                        {
                            throw new InvalidOperationException($"Cannot inward item '{prodName ?? actualProdNum}': calculated expiry date ({expiryDate:yyyy-MM-dd}) is already in the past.");
                        }

                        // 2. Create Stock Batch for FEFO tracking
                        var batchId = $"bat_{DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()}_{itemIdx}";
                        await conn.ExecuteAsync(
                            @"INSERT INTO stock_batches (id, product_id, store_id, grn_id, batch_no, expiry_date, qty_received, qty_remaining, cost_price)
                              VALUES (@Id, @ProdId, @StoreId, @GrnId, @BatchNo, @ExpiryDate, @Qty, @Qty, @Cost)",
                            new {
                                Id = batchId,
                                ProdId = resolvedProdId,
                                StoreId = targetStoreId,
                                GrnId = id,
                                BatchNo = batchNo,
                                ExpiryDate = expiryDate,
                                Qty = receivedQty,
                                Cost = costPrice
                            },
                            transaction: tx
                        );

                        // 3. Record in Stock Movements Ledger
                        string inwMvtId = $"mvt_{DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()}_{itemIdx}_{Guid.NewGuid():N}"[..32];
                        await conn.ExecuteAsync(
                            @"INSERT INTO stock_movements (id, product_id, store_id, batch_id, movement_type, qty_delta, qty_after, reference_doc, created_by)
                              VALUES (@Id, @ProdId, @StoreId, @BatchId, 'INWARD', @QtyDelta, @QtyAfter, @RefDoc, @CreatedBy)",
                            new {
                                Id = inwMvtId,
                                ProdId = resolvedProdId,
                                StoreId = targetStoreId,
                                BatchId = batchId,
                                QtyDelta = receivedQty,
                                QtyAfter = receivedQty,
                                RefDoc = grnDocNumber,
                                CreatedBy = userId ?? "user_admin_01"
                            },
                            transaction: tx
                        );

                        // 4. Update Product Catalog Stock Quantity
                        await conn.ExecuteAsync(@"
                            UPDATE products
                            SET stock_quantity = stock_quantity + @Qty, updated_at = NOW()
                            WHERE id = @ResolvedId AND (store_id = @StoreId OR store_id IS NULL)
                        ", new { Qty = receivedQty, ResolvedId = resolvedProdId, StoreId = targetStoreId }, transaction: tx);

                        // 5. Generate Serialized QR Label Units (<ProductNumber>-<BatchNo>-<Serial>)
                        int labelsToGenerate = (int)Math.Floor(receivedQty);
                        if (itm.TryGetProperty("labelsCount", out var lcProp) || itm.TryGetProperty("labelsPerLine", out lcProp))
                        {
                            if (lcProp.TryGetInt32(out var customLc) && customLc >= 0)
                            {
                                labelsToGenerate = customLc;
                            }
                        }
                        if (labelsToGenerate > 500) labelsToGenerate = 500;

                        for (int s = 1; s <= labelsToGenerate; s++)
                        {
                            string serialCode = $"{actualProdNum}-{batchNo}-{s:D3}";
                            string labelUnitId = $"lbl_{DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()}_{itemIdx}_{s}";
                            await conn.ExecuteAsync(@"
                                INSERT INTO label_units (id, store_id, product_id, batch_id, grn_id, code, status, created_at)
                                VALUES (@Id, @StoreId, @ProdId, @BatchId, @GrnId, @Code, 'InStock', NOW())
                                ON CONFLICT (code) DO NOTHING",
                                new {
                                    Id = labelUnitId,
                                    StoreId = targetStoreId,
                                    ProdId = resolvedProdId,
                                    BatchId = batchId,
                                    GrnId = id,
                                    Code = serialCode
                                },
                                transaction: tx
                            );
                        }

                        itemIdx++;
                    }
                }
            }

            await tx.CommitAsync();
            return res;
        }
        catch
        {
            await tx.RollbackAsync();
            throw;
        }
    }

    // -------------------------------------------------------------
    // Material Returns
    // -------------------------------------------------------------
    public async Task<IEnumerable<dynamic>> GetReturnReasonsAsync()
    {
        using var conn = CreateConn();
        return await conn.QueryAsync("SELECT id as \"Id\", name as \"Name\" FROM return_reasons ORDER BY name ASC");
    }

    public async Task<IEnumerable<dynamic>> GetMaterialReturnsAsync(string? reasonId = null, string? vendorId = null, string? search = null, string? storeId = null)
    {
        using var conn = CreateConn();
        var sql = @"
            SELECT 
                id as ""Id"", 
                document_number as ""DocumentNumber"", 
                date as ""Date"", 
                vendor_id as ""VendorId"", 
                vendor_name as ""VendorName"", 
                store_id as ""StoreId"",
                material_return_id as ""MaterialReturnId"",
                return_reason as ""ReturnReason"",
                total_return_amount as ""TotalReturnAmount"",
                status as ""Status"",
                items as ""Items"",
                created_at as ""CreatedAt""
            FROM material_returns 
            WHERE record_status = 0
        ";
        var p = new DynamicParameters();
        if (!string.IsNullOrWhiteSpace(storeId))
        {
            sql += " AND store_id = @StoreId";
            p.Add("StoreId", storeId.Trim());
        }
        if (!string.IsNullOrWhiteSpace(reasonId) && reasonId != "All")
        {
            sql += " AND material_return_id = @ReasonId";
            p.Add("ReasonId", reasonId);
        }
        if (!string.IsNullOrWhiteSpace(vendorId) && vendorId != "All")
        {
            sql += " AND vendor_id = @VendorId";
            p.Add("VendorId", vendorId);
        }
        if (!string.IsNullOrWhiteSpace(search))
        {
            sql += " AND (document_number ILIKE @Search OR vendor_name ILIKE @Search OR return_reason ILIKE @Search)";
            p.Add("Search", $"%{search}%");
        }
        sql += " ORDER BY created_at DESC";
        return await conn.QueryAsync(sql, p);
    }

    public async Task<dynamic?> GetMaterialReturnByIdAsync(string id)
    {
        using var conn = CreateConn();
        var sql = @"
            SELECT 
                id as ""Id"", 
                document_number as ""DocumentNumber"", 
                date as ""Date"", 
                vendor_id as ""VendorId"", 
                vendor_name as ""VendorName"", 
                store_id as ""StoreId"",
                material_return_id as ""MaterialReturnId"",
                return_reason as ""ReturnReason"",
                total_return_amount as ""TotalReturnAmount"",
                status as ""Status"",
                items as ""Items"",
                created_at as ""CreatedAt""
            FROM material_returns 
            WHERE (id = @Id OR document_number = @Id) AND record_status = 0
        ";
        return await conn.QueryFirstOrDefaultAsync(sql, new { Id = id });
    }

    public async Task<object> GetMaterialReturnStatsAsync(string? storeId = null)
    {
        using var conn = CreateConn();
        var p = new DynamicParameters();
        var sql = @"
            SELECT 
                COUNT(*) as totalreturns,
                COALESCE(SUM(total_return_amount), 0) as totalreturnvalue,
                COUNT(CASE WHEN status = 'Credit Note Pending' THEN 1 END) as pendingcreditnotes,
                COUNT(CASE WHEN return_reason ILIKE '%Expired%' THEN 1 END) as expiredreturns
            FROM material_returns 
            WHERE record_status = 0
        ";
        if (!string.IsNullOrWhiteSpace(storeId))
        {
            sql += " AND store_id = @StoreId";
            p.Add("StoreId", storeId.Trim());
        }
        var row = await conn.QueryFirstOrDefaultAsync(sql, p);
        int totalReturns = row != null ? (int)(row.totalreturns ?? 0) : 0;
        decimal totalReturnValue = row != null ? (decimal)(row.totalreturnvalue ?? 0) : 0m;
        int pendingCreditNotes = row != null ? (int)(row.pendingcreditnotes ?? 0) : 0;
        int expiredReturns = row != null ? (int)(row.expiredreturns ?? 0) : 0;

        return new
        {
            TotalReturns = totalReturns,
            TotalReturnValue = totalReturnValue,
            PendingCreditNotes = pendingCreditNotes,
            ExpiredReturns = expiredReturns
        };
    }

    public async Task<dynamic> CreateMaterialReturnAsync(JsonElement data, string? storeId = null, string? userId = "user_admin_01")
    {
        var id = $"mrn_{DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()}";

        using var conn = (NpgsqlConnection)CreateConn();
        await conn.OpenAsync();
        using var tx = await conn.BeginTransactionAsync();

        try
        {
            var requestedStoreId = GetJsonString(data, "storeId", "StoreId");
            var targetStoreId = !string.IsNullOrWhiteSpace(storeId)
                ? storeId.Trim()
                : (!string.IsNullOrWhiteSpace(requestedStoreId) ? requestedStoreId.Trim() : "store_mum_01");

            var fy = GetCurrentFinancialYear();
            var mrnSeq = await AllocateDocumentSequenceAsync(targetStoreId, "MRN", fy, tx);
            var docNum = $"MRN-{fy}-{mrnSeq:D6}";

            var vendorId = GetJsonString(data, "vendorId", "VendorId") ?? "vnd_01";
            var vendorName = GetJsonString(data, "vendorName", "VendorName");
            if (string.IsNullOrWhiteSpace(vendorName))
            {
                vendorName = await conn.QueryFirstOrDefaultAsync<string>(
                    "SELECT name FROM vendors WHERE id = @Id", new { Id = vendorId }, transaction: tx) ?? "Supplier";
            }

            var materialReturnId = GetJsonString(data, "materialReturnId", "returnReasonId", "reasonId") ?? "ret_01";
            var returnReason = GetJsonString(data, "returnReason", "reason");
            if (string.IsNullOrWhiteSpace(returnReason))
            {
                returnReason = await conn.QueryFirstOrDefaultAsync<string>(
                    "SELECT name FROM return_reasons WHERE id = @Id", new { Id = materialReturnId }, transaction: tx) ?? "Expired Goods";
            }

            decimal totalAmount = GetJsonDecimal(data, "totalReturnAmount", "totalAmount");
            var hasItems = TryGetJsonProperty(data, out var itemsArray, "items", "Items") && itemsArray.ValueKind == JsonValueKind.Array;
            var itemsJson = hasItems ? itemsArray.GetRawText() : "[]";

            // Decrement inventory stock and deduct from batches
            if (hasItems)
            {
                foreach (var itm in itemsArray.EnumerateArray())
                {
                    var prodId = GetJsonString(itm, "productId", "id") ?? "";
                    var batchBarcode = GetJsonString(itm, "batchBarcode", "batchNo");
                    decimal qty = GetJsonDecimal(itm, "quantity", "returnQty", "qty");
                    decimal rate = GetJsonDecimal(itm, "rate", "cost", "costPrice", "unitCost");
                    if (totalAmount <= 0 && qty > 0 && rate > 0)
                    {
                        totalAmount += qty * rate;
                    }

                    if (!string.IsNullOrWhiteSpace(prodId) && qty > 0)
                    {
                        // 1. Resolve product
                        var prodRow = await conn.QueryFirstOrDefaultAsync(
                            "SELECT id FROM products WHERE (id = @Id OR product_number = @Id) AND (store_id = @StoreId OR store_id IS NULL) LIMIT 1",
                            new { Id = prodId, StoreId = targetStoreId },
                            transaction: tx
                        );
                        string actualProdId = prodRow != null ? (string)prodRow.id : prodId;

                        // 2. Find matching batch or earliest batch
                        string? targetBatchId = null;
                        if (!string.IsNullOrWhiteSpace(batchBarcode))
                        {
                            targetBatchId = await conn.QueryFirstOrDefaultAsync<string>(
                                "SELECT id FROM stock_batches WHERE product_id = @ProdId AND store_id = @StoreId AND batch_no = @BNo LIMIT 1",
                                new { ProdId = actualProdId, StoreId = targetStoreId, BNo = batchBarcode },
                                transaction: tx
                            );
                        }

                        if (targetBatchId == null)
                        {
                            targetBatchId = await conn.QueryFirstOrDefaultAsync<string>(
                                "SELECT id FROM stock_batches WHERE product_id = @ProdId AND store_id = @StoreId AND qty_remaining > 0 ORDER BY expiry_date ASC LIMIT 1",
                                new { ProdId = actualProdId, StoreId = targetStoreId },
                                transaction: tx
                            );
                        }

                        if (!string.IsNullOrEmpty(targetBatchId))
                        {
                            await conn.ExecuteAsync(
                                "UPDATE stock_batches SET qty_remaining = GREATEST(0, qty_remaining - @Qty) WHERE id = @BId",
                                new { Qty = qty, BId = targetBatchId },
                                transaction: tx
                            );
                        }

                        // 3. Update products overall stock
                        var updatedStock = await conn.ExecuteScalarAsync<decimal>(@"
                            UPDATE products
                            SET stock_quantity = GREATEST(0, stock_quantity - @Qty), updated_at = NOW()
                            WHERE id = @Id AND (store_id = @StoreId OR store_id IS NULL)
                            RETURNING stock_quantity
                        ", new { Qty = qty, Id = actualProdId, StoreId = targetStoreId }, transaction: tx);

                        // 4. Record in stock_movements
                        string retMvtId = $"mvt_{DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()}_{Guid.NewGuid():N}"[..32];
                        await conn.ExecuteAsync(
                            @"INSERT INTO stock_movements (id, product_id, store_id, batch_id, movement_type, qty_delta, qty_after, reference_doc, created_by)
                              VALUES (@Id, @ProdId, @StoreId, @BId, 'RETURN_OUTWARD', @QtyDelta, @QtyAfter, @RefDoc, @CreatedBy)",
                            new {
                                Id = retMvtId,
                                ProdId = actualProdId,
                                StoreId = targetStoreId,
                                BId = targetBatchId,
                                QtyDelta = -qty,
                                QtyAfter = updatedStock,
                                RefDoc = docNum,
                                CreatedBy = userId ?? "user_admin_01"
                            },
                            transaction: tx
                        );
                    }
                }
            }

            var sql = @"
                INSERT INTO material_returns (id, document_number, vendor_id, vendor_name, store_id, material_return_id, return_reason, total_return_amount, status, items)
                VALUES (@Id, @DocNum, @VendorId, @VendorName, @StoreId, @MaterialReturnId, @ReturnReason, @Total, 'Credit Note Pending', @Items::jsonb)
                RETURNING id as ""Id"", document_number as ""DocumentNumber"", date as ""Date"", 
                          vendor_id as ""VendorId"", vendor_name as ""VendorName"", store_id as ""StoreId"",
                          material_return_id as ""MaterialReturnId"", return_reason as ""ReturnReason"",
                          total_return_amount as ""TotalReturnAmount"", status as ""Status"", items as ""Items"";
            ";
            var res = await conn.QuerySingleAsync(sql, new {
                Id = id,
                DocNum = docNum,
                VendorId = vendorId,
                VendorName = vendorName,
                StoreId = targetStoreId,
                MaterialReturnId = materialReturnId,
                ReturnReason = returnReason,
                Total = totalAmount,
                Items = itemsJson
            }, transaction: tx);

            await tx.CommitAsync();
            return res;
        }
        catch
        {
            await tx.RollbackAsync();
            throw;
        }
    }

    public async Task<dynamic?> UpdateMaterialReturnStatusAsync(string id, string status)
    {
        using var conn = CreateConn();
        var sql = @"
            UPDATE material_returns
            SET status = @Status, updated_at = NOW()
            WHERE (id = @Id OR document_number = @Id) AND record_status = 0
            RETURNING id as ""Id"", document_number as ""DocumentNumber"", date as ""Date"", 
                      vendor_id as ""VendorId"", vendor_name as ""VendorName"",
                      material_return_id as ""MaterialReturnId"", return_reason as ""ReturnReason"",
                      total_return_amount as ""TotalReturnAmount"", status as ""Status"", items as ""Items"";
        ";
        return await conn.QueryFirstOrDefaultAsync(sql, new { Id = id, Status = status });
    }

    // -------------------------------------------------------------
    // Reports & Dashboard KPIs
    // -------------------------------------------------------------
    public async Task<dynamic> GetDashboardKpisAsync(string? storeId = null)
    {
        using var conn = CreateConn();
        var p = new DynamicParameters();
        var salesSql = @"
            SELECT 
                COUNT(*) as TotalInvoices,
                COUNT(*) FILTER (WHERE record_status = 0) as ActiveInvoices,
                COALESCE(SUM(amount) FILTER (WHERE record_status = 0), 0) as TotalSales,
                COALESCE(SUM(amount) FILTER (WHERE record_status = 0 AND mode_of_payment = 0), 0) as CashSales,
                COALESCE(SUM(amount) FILTER (WHERE record_status = 0 AND mode_of_payment = 1), 0) as UpiSales,
                COALESCE(SUM(amount) FILTER (WHERE record_status = 0 AND mode_of_payment = 2), 0) as CardSales,
                COALESCE(SUM(cgst + sgst + igst) FILTER (WHERE record_status = 0), 0) as TotalTax
            FROM invoices
            WHERE 1=1
        ";
        if (!string.IsNullOrWhiteSpace(storeId))
        {
            salesSql += " AND store_id = @StoreId";
            p.Add("StoreId", storeId.Trim());
        }
        salesSql += ";";

        var salesRow = await conn.QueryFirstOrDefaultAsync(salesSql, p);
        decimal totalSales = salesRow != null ? (decimal)(salesRow.totalsales ?? 0) : 0m;
        decimal cashSales = salesRow != null ? (decimal)(salesRow.cashsales ?? 0) : 0m;
        decimal upiSales = salesRow != null ? (decimal)(salesRow.upisales ?? 0) : 0m;
        decimal cardSales = salesRow != null ? (decimal)(salesRow.cardsales ?? 0) : 0m;
        decimal totalTax = salesRow != null ? (decimal)(salesRow.totaltax ?? 0) : 0m;
        int activeInvoices = salesRow != null ? (int)(salesRow.activeinvoices ?? 0) : 0;
        int invoiceCount = salesRow != null ? (int)(salesRow.totalinvoices ?? 0) : 0;

        var prodSql = "SELECT id as Id, name as Name, product_number as ProductNumber, cost as Cost, is_exp_date as IsExpDate, days as Days, stock_quantity as StockQuantity FROM products WHERE record_status = 0";
        if (!string.IsNullOrWhiteSpace(storeId))
        {
            prodSql += " AND store_id = @StoreId";
        }
        var products = (await conn.QueryAsync<(string Id, string Name, string ProductNumber, decimal Cost, bool IsExpDate, int? Days, decimal StockQuantity)>(
            prodSql, p
        )).ToList();
        var lowStockCount = products.Count(prod => prod.StockQuantity < 20);

        var batchExpirySql = @"
            SELECT
                COUNT(*) FILTER (WHERE qty_remaining > 0 AND expiry_date <= (CURRENT_DATE + INTERVAL '7 days')) AS ExpiringCount,
                COUNT(*) FILTER (WHERE qty_remaining > 0 AND expiry_date <= CURRENT_DATE) AS ExpiredCount
            FROM stock_batches
            WHERE (@StoreId IS NULL OR store_id = @StoreId);
        ";
        var batchExpiryRow = await conn.QueryFirstOrDefaultAsync(batchExpirySql, new { StoreId = !string.IsNullOrWhiteSpace(storeId) ? storeId.Trim() : null });
        int expiringCount = batchExpiryRow != null ? (int)(batchExpiryRow.expiringcount ?? 0) : 0;
        int expiredCount = batchExpiryRow != null ? (int)(batchExpiryRow.expiredcount ?? 0) : 0;

        var recentInvoices = (await GetInvoicesAsync(null, null, null, null, "all", storeId)).Take(5);

        return new
        {
            totalSales,
            cashSales,
            upiSales,
            cardSales,
            totalTax,
            invoiceCount = activeInvoices,
            totalInvoices = invoiceCount,
            totalProducts = products.Count,
            lowStockCount,
            expiringCount,
            expiredCount,
            recentInvoices
        };
    }

    public async Task<dynamic> GetDailySalesReportAsync(string? targetDate, string? storeId = null)
    {
        using var conn = CreateConn();
        
        var sql = @"
            SELECT 
                TO_CHAR(date, 'YYYY-MM-DD') as Date,
                COUNT(*) as InvoicesCount,
                COALESCE(SUM(amount) FILTER (WHERE mode_of_payment = 0), 0) as CashTotal,
                COALESCE(SUM(amount) FILTER (WHERE mode_of_payment = 1), 0) as UpiTotal,
                COALESCE(SUM(amount) FILTER (WHERE mode_of_payment = 2), 0) as CardTotal,
                COALESCE(SUM(cgst + sgst + igst), 0) as TaxCollected,
                COALESCE(SUM(amount), 0) as GrandTotal
            FROM invoices
            WHERE record_status = 0
        ";

        var p = new DynamicParameters();
        if (!string.IsNullOrWhiteSpace(storeId))
        {
            sql += " AND store_id = @StoreId";
            p.Add("StoreId", storeId.Trim());
        }
        if (!string.IsNullOrWhiteSpace(targetDate))
        {
            sql += " AND TO_CHAR(date, 'YYYY-MM-DD') = @TargetDate";
            p.Add("TargetDate", targetDate.Trim());
        }

        sql += " GROUP BY TO_CHAR(date, 'YYYY-MM-DD') ORDER BY Date DESC";

        var rows = (await conn.QueryAsync(sql, p)).ToList();

        var dailyBreakdown = rows.Select(r => new
        {
            Date = (string)r.date,
            InvoicesCount = (int)r.invoicescount,
            CashTotal = (decimal)r.cashtotal,
            UpiTotal = (decimal)r.upitotal,
            CardTotal = (decimal)r.cardtotal,
            TaxCollected = (decimal)r.taxcollected,
            GrandTotal = (decimal)r.grandtotal
        }).ToList();

        var totalInvoices = dailyBreakdown.Sum(d => d.InvoicesCount);
        var totalGross = dailyBreakdown.Sum(d => d.GrandTotal);
        var totalCash = dailyBreakdown.Sum(d => d.CashTotal);
        var totalUpi = dailyBreakdown.Sum(d => d.UpiTotal);
        var totalCard = dailyBreakdown.Sum(d => d.CardTotal);
        var totalTax = dailyBreakdown.Sum(d => d.TaxCollected);

        var invSql = "SELECT id as Id, document_number as DocumentNumber, date as Date, amount as Amount, mode_of_payment as ModeOfPayment, cgst as Cgst, sgst as Sgst, igst as Igst FROM invoices WHERE record_status = 0";
        if (!string.IsNullOrWhiteSpace(storeId))
        {
            invSql += " AND store_id = @StoreId";
        }
        if (!string.IsNullOrWhiteSpace(targetDate))
        {
            invSql += " AND TO_CHAR(date, 'YYYY-MM-DD') = @TargetDate";
        }
        invSql += " ORDER BY date DESC LIMIT 50";
        var invRows = (await conn.QueryAsync(invSql, p)).ToList();

        return new
        {
            date = targetDate ?? "All Recorded Days",
            summary = new
            {
                totalInvoices,
                grossSales = totalGross,
                cashSales = totalCash,
                upiSales = totalUpi,
                cardSales = totalCard,
                taxCollected = totalTax
            },
            dailyBreakdown,
            invoices = invRows
        };
    }

    public async Task<IEnumerable<dynamic>> GetVendorWiseSalesReportAsync(string? storeId = null)
    {
        using var conn = CreateConn();
        var vendors = (await GetVendorsAsync(null)).ToList();
        var invoices = (await GetInvoicesAsync(null, null, null, null, "active", storeId)).ToList();

        // Derive product -> supplier vendor dynamically from stock_batches + material_inward & purchase_orders
        var productToVendor = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);

        var batchSql = @"
            SELECT b.product_id, mi.vendor_id
            FROM stock_batches b
            JOIN material_inward mi ON b.grn_id = mi.id
            WHERE mi.vendor_id IS NOT NULL
              AND (@StoreId IS NULL OR b.store_id = @StoreId)
            ORDER BY b.created_at ASC;
        ";
        var batchMappings = await conn.QueryAsync(batchSql, new { StoreId = !string.IsNullOrWhiteSpace(storeId) ? storeId.Trim() : null });
        foreach (var bm in batchMappings)
        {
            if (bm.product_id != null && bm.vendor_id != null)
                productToVendor[(string)bm.product_id] = (string)bm.vendor_id;
        }

        var inwardAndPoRows = await conn.QueryAsync(@"
            SELECT vendor_id, items::text AS items_raw FROM material_inward WHERE record_status = 0 AND vendor_id IS NOT NULL
            UNION ALL
            SELECT vendor_id, items::text AS items_raw FROM purchase_orders WHERE record_status = 0 AND vendor_id IS NOT NULL
        ");
        foreach (var row in inwardAndPoRows)
        {
            if (row.vendor_id == null || row.items_raw == null) continue;
            string vId = (string)row.vendor_id;
            try
            {
                using var doc = JsonDocument.Parse((string)row.items_raw);
                if (doc.RootElement.ValueKind != JsonValueKind.Array) continue;
                foreach (var itm in doc.RootElement.EnumerateArray())
                {
                    var pId = GetJsonString(itm, "productId", "ProductId", "id");
                    var pNum = GetJsonString(itm, "productNumber", "ProductNumber", "barcode", "Barcode");
                    if (!string.IsNullOrWhiteSpace(pId) && !productToVendor.ContainsKey(pId))
                        productToVendor[pId] = vId;
                    if (!string.IsNullOrWhiteSpace(pNum) && !productToVendor.ContainsKey(pNum))
                        productToVendor[pNum] = vId;
                }
            }
            catch { }
        }

        var totalsByVendor = new Dictionary<string, (int ItemsSold, decimal TotalQty, decimal SalesValue)>(StringComparer.OrdinalIgnoreCase);
        foreach (var inv in invoices)
        {
            if (inv.Items == null) continue;
            foreach (var itm in inv.Items)
            {
                string? mappedVendorId = null;
                if (!string.IsNullOrWhiteSpace(itm.ProductId) && productToVendor.TryGetValue(itm.ProductId, out var vid1))
                    mappedVendorId = vid1;
                else if (!string.IsNullOrWhiteSpace(itm.ProductNumber) && productToVendor.TryGetValue(itm.ProductNumber, out var vid2))
                    mappedVendorId = vid2;

                if (mappedVendorId == null)
                    mappedVendorId = "__UNASSIGNED__";

                totalsByVendor.TryGetValue(mappedVendorId, out var curr);
                totalsByVendor[mappedVendorId] = (curr.ItemsSold + 1, curr.TotalQty + itm.Quantity, curr.SalesValue + itm.Total);
            }
        }

        var result = new List<dynamic>();
        foreach (var v in vendors)
        {
            totalsByVendor.TryGetValue(v.Id, out var agg);
            result.Add(new
            {
                VendorCode = v.VendorCode,
                VendorName = v.Name,
                City = v.City ?? "Mumbai",
                ItemsSold = agg.ItemsSold,
                TotalQuantity = agg.TotalQty,
                SalesValue = agg.SalesValue,
                MarginEarned = Math.Round(agg.SalesValue * 0.15m, 2)
            });
        }

        if (totalsByVendor.TryGetValue("__UNASSIGNED__", out var unassigned) && unassigned.SalesValue > 0)
        {
            result.Add(new
            {
                VendorCode = "DIRECT",
                VendorName = "Direct / Unassigned Inventory",
                City = "-",
                ItemsSold = unassigned.ItemsSold,
                TotalQuantity = unassigned.TotalQty,
                SalesValue = unassigned.SalesValue,
                MarginEarned = Math.Round(unassigned.SalesValue * 0.15m, 2)
            });
        }
        return result;
    }

    public async Task<IEnumerable<dynamic>> GetVendorWiseExpiredStockReportAsync(string? storeId = null)
    {
        using var conn = CreateConn();
        var sql = @"
            SELECT 
                b.id as ""Id"",
                COALESCE(v.vendor_code, 'VND-GEN') as ""VendorCode"",
                COALESCE(v.name, 'Direct Inward / Supplier') as ""VendorName"",
                p.name as ""ProductName"",
                b.batch_no as ""BatchBarcode"",
                TO_CHAR(b.expiry_date, 'YYYY-MM-DD') as ""ExpiryDate"",
                GREATEST(0, EXTRACT(DAY FROM (b.expiry_date::timestamp - CURRENT_DATE::timestamp))::int) as ""DaysRemaining"",
                (b.expiry_date <= CURRENT_DATE) as ""IsOverdue"",
                b.qty_remaining as ""Quantity"",
                COALESCE(b.cost_price, p.cost) as ""CostPrice"",
                ROUND(b.qty_remaining * COALESCE(b.cost_price, p.cost), 2) as ""LossValue"",
                ROUND(b.qty_remaining * COALESCE(b.cost_price, p.cost), 2) as ""TotalLossValue""
            FROM stock_batches b
            JOIN products p ON b.product_id = p.id
            LEFT JOIN material_inward mi ON b.grn_id = mi.id
            LEFT JOIN vendors v ON mi.vendor_id = v.id
            WHERE b.qty_remaining > 0
              AND (b.expiry_date <= (CURRENT_DATE + INTERVAL '60 days'))
              AND (@StoreId IS NULL OR b.store_id = @StoreId)
            ORDER BY b.expiry_date ASC;
        ";
        var param = new DynamicParameters();
        param.Add("StoreId", !string.IsNullOrWhiteSpace(storeId) ? storeId.Trim() : null);
        return await conn.QueryAsync(sql, param);
    }

    // -------------------------------------------------------------
    // Users & Roles
    // -------------------------------------------------------------
    public async Task<IEnumerable<UserDto>> GetUsersAsync()
    {
        using var conn = CreateConn();
        var sql = "SELECT id as Id, name as Name, email as Email, role as Role, store as Store, store_id as StoreId, status as Status, last_login as LastLogin FROM users WHERE record_status = 0 ORDER BY created_at";
        return await conn.QueryAsync<UserDto>(sql);
    }

    public async Task<UserDto> CreateUserAsync(UserDto u, string? password = null)
    {
        var id = $"user_{DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()}";
        using var conn = CreateConn();

        var resolvedStoreId = !string.IsNullOrWhiteSpace(u.StoreId) ? u.StoreId.Trim() : null;
        var resolvedStoreName = !string.IsNullOrWhiteSpace(u.Store) ? u.Store.Trim() : null;

        if (resolvedStoreId == null && resolvedStoreName != null)
        {
            resolvedStoreId = await conn.QueryFirstOrDefaultAsync<string?>(
                "SELECT id FROM stores WHERE LOWER(name) = LOWER(@Name) AND record_status = 0 LIMIT 1",
                new { Name = resolvedStoreName });
        }
        resolvedStoreId ??= "store_mum_01";

        if (resolvedStoreName == null)
        {
            resolvedStoreName = await conn.QueryFirstOrDefaultAsync<string?>(
                "SELECT name FROM stores WHERE id = @Id LIMIT 1",
                new { Id = resolvedStoreId }) ?? "DailyMart Express (Mumbai)";
        }

        string? passwordHash = !string.IsNullOrWhiteSpace(password)
            ? BCrypt.Net.BCrypt.HashPassword(password.Trim(), 11)
            : null;

        var sql = @"
            INSERT INTO users (id, name, email, role, store, store_id, password_hash, status, last_login)
            VALUES (@Id, @Name, @Email, @Role, @Store, @StoreId, @PasswordHash, COALESCE(NULLIF(@Status, ''), 'Active'), 'Never')
            RETURNING id as Id, name as Name, email as Email, role as Role, store as Store, store_id as StoreId, status as Status, last_login as LastLogin;
        ";
        return await conn.QuerySingleAsync<UserDto>(sql, new {
            Id = id,
            u.Name,
            Email = u.Email.Trim(),
            Role = string.IsNullOrEmpty(u.Role) ? "Cashier" : u.Role,
            Store = resolvedStoreName,
            StoreId = resolvedStoreId,
            PasswordHash = passwordHash,
            u.Status
        });
    }

    public async Task<object> GetUserStatsAsync()
    {
        using var conn = CreateConn();
        var sql = @"
            SELECT 
                COUNT(*) FILTER (WHERE record_status = 0) as TotalUsers,
                COUNT(*) FILTER (WHERE record_status = 0 AND LOWER(role) = 'admin') as Admins,
                COUNT(*) FILTER (WHERE record_status = 0 AND LOWER(role) LIKE '%manager%' AND LOWER(role) NOT LIKE '%inventory%') as StoreManagers,
                COUNT(*) FILTER (WHERE record_status = 0 AND LOWER(role) = 'cashier') as Cashiers,
                COUNT(*) FILTER (WHERE record_status = 0 AND LOWER(role) LIKE '%inventory%') as InventoryManagers
            FROM users;
        ";
        var row = await conn.QueryFirstOrDefaultAsync(sql);
        return new
        {
            totalUsers = (int)(row?.totalusers ?? 0),
            admins = (int)(row?.admins ?? 0),
            storeManagers = (int)(row?.storemanagers ?? 0),
            cashiers = (int)(row?.cashiers ?? 0),
            inventoryManagers = (int)(row?.inventorymanagers ?? 0)
        };
    }

    public async Task<UserDto?> UpdateUserRoleAsync(string id, string role)
    {
        using var conn = CreateConn();
        var sql = "UPDATE users SET role = @Role, updated_at = NOW() WHERE id = @Id RETURNING id as Id, name as Name, email as Email, role as Role, store as Store, store_id as StoreId, status as Status, last_login as LastLogin";
        return await conn.QueryFirstOrDefaultAsync<UserDto>(sql, new { Id = id, Role = role });
    }

    public async Task<UserDto?> UpdateUserAsync(string id, UserDto u, string? password = null)
    {
        using var conn = CreateConn();
        var resolvedStoreId = !string.IsNullOrWhiteSpace(u.StoreId) ? u.StoreId.Trim() : null;
        if (resolvedStoreId == null && !string.IsNullOrWhiteSpace(u.Store))
        {
            resolvedStoreId = await conn.QueryFirstOrDefaultAsync<string?>(
                "SELECT id FROM stores WHERE LOWER(name) = LOWER(@Name) AND record_status = 0 LIMIT 1",
                new { Name = u.Store.Trim() });
        }

        string? passwordHash = !string.IsNullOrWhiteSpace(password)
            ? BCrypt.Net.BCrypt.HashPassword(password.Trim(), 11)
            : null;

        var sql = @"
            UPDATE users
            SET name = COALESCE(@Name, name),
                email = COALESCE(@Email, email),
                role = COALESCE(@Role, role),
                store = COALESCE(@Store, store),
                store_id = COALESCE(@StoreId, store_id),
                status = COALESCE(@Status, status),
                password_hash = COALESCE(@PasswordHash, password_hash),
                updated_at = NOW()
            WHERE id = @Id
            RETURNING id as Id, name as Name, email as Email, role as Role, store as Store, store_id as StoreId, status as Status, last_login as LastLogin;
        ";
        return await conn.QueryFirstOrDefaultAsync<UserDto>(sql, new {
            Id = id,
            u.Name,
            u.Email,
            u.Role,
            u.Store,
            StoreId = resolvedStoreId,
            u.Status,
            PasswordHash = passwordHash
        });
    }

    public async Task<bool> DeleteUserAsync(string id)
    {
        using var conn = CreateConn();
        var rows = await conn.ExecuteAsync("UPDATE users SET record_status = 1, updated_at = NOW() WHERE id = @Id", new { Id = id });
        return rows > 0;
    }

    public async Task<IEnumerable<dynamic>> GetPermissionsMatrixAsync()
    {
        using var conn = CreateConn();
        return await conn.QueryAsync("SELECT module as \"module\", admin_perm as \"admin\", COALESCE(manager_perm, '{\"view\": true, \"create\": true, \"edit\": true, \"delete\": false, \"export\": true}'::jsonb) as \"manager\", cashier_perm as \"cashier\", inventory_perm as \"inventory\" FROM permissions_matrix ORDER BY id");
    }

    public async Task<bool> UpdatePermissionAsync(string module, string role, string action, bool val)
    {
        var col = role?.Trim().ToLowerInvariant() switch
        {
            "admin" => "admin_perm",
            "manager" or "storemanager" or "store_manager" or "store manager" => "manager_perm",
            "cashier" => "cashier_perm",
            "inventory" or "inventorymanager" or "inventory_manager" or "inventory manager" => "inventory_perm",
            _ => throw new ArgumentException($"Unsupported role '{role}'.", nameof(role))
        };

        var normalizedAction = action?.Trim().ToLowerInvariant() ?? string.Empty;
        if (normalizedAction is not ("view" or "create" or "edit" or "delete" or "export"))
        {
            throw new ArgumentException($"Unsupported permission action '{action}'.", nameof(action));
        }

        using var conn = CreateConn();
        var sql = $"UPDATE permissions_matrix SET {col} = jsonb_set({col}, ARRAY[@Action]::text[], to_jsonb(@Val), true) WHERE module = @Module";
        var rows = await conn.ExecuteAsync(sql, new { Action = normalizedAction, Val = val, Module = module });
        return rows > 0;
    }

    public async Task<bool> SavePermissionsMatrixBulkAsync(IEnumerable<PermissionMatrixRowDto> rows)
    {
        using var conn = CreateConn();
        foreach (var row in rows)
        {
            var adminJson = row.Admin is string aStr ? aStr : System.Text.Json.JsonSerializer.Serialize(row.Admin);
            var cashierJson = row.Cashier is string cStr ? cStr : System.Text.Json.JsonSerializer.Serialize(row.Cashier);
            var invJson = row.Inventory is string iStr ? iStr : System.Text.Json.JsonSerializer.Serialize(row.Inventory);
            var managerJson = row.Manager != null
                ? (row.Manager is string mStr ? mStr : System.Text.Json.JsonSerializer.Serialize(row.Manager))
                : null;

            var sql = @"UPDATE permissions_matrix 
                        SET admin_perm = @Admin::jsonb, 
                            manager_perm = COALESCE(@Manager::jsonb, manager_perm),
                            cashier_perm = @Cashier::jsonb, 
                            inventory_perm = @Inventory::jsonb 
                        WHERE LOWER(module) = LOWER(@Module)";
            await conn.ExecuteAsync(sql, new {
                Admin = adminJson,
                Manager = managerJson,
                Cashier = cashierJson,
                Inventory = invJson,
                Module = row.Module
            });
        }
        return true;
    }

    // -------------------------------------------------------------
    // Production Authentication & Refresh Tokens
    // -------------------------------------------------------------
    public async Task<UserAuthRecord?> GetUserByEmailForAuthAsync(string email)
    {
        using var conn = CreateConn();
        var sql = @"
            SELECT id as Id, name as Name, email as Email, role as Role, 
                   store as Store, store_id as StoreId, password_hash as PasswordHash, 
                   failed_attempts as FailedAttempts, locked_until as LockedUntil, 
                   status as Status, record_status as RecordStatus
            FROM users 
            WHERE LOWER(email) = LOWER(@Email) AND record_status = 0
            LIMIT 1;
        ";
        return await conn.QueryFirstOrDefaultAsync<UserAuthRecord>(sql, new { Email = email.Trim() });
    }

    public async Task RecordFailedLoginAsync(string userId)
    {
        using var conn = CreateConn();
        var sql = @"
            UPDATE users 
            SET failed_attempts = failed_attempts + 1,
                locked_until = CASE WHEN failed_attempts + 1 >= 5 THEN NOW() + INTERVAL '15 minutes' ELSE locked_until END,
                updated_at = NOW()
            WHERE id = @UserId;
        ";
        await conn.ExecuteAsync(sql, new { UserId = userId });
    }

    public async Task ResetFailedLoginAndSetLastLoginAsync(string userId)
    {
        using var conn = CreateConn();
        var sql = @"
            UPDATE users 
            SET failed_attempts = 0,
                locked_until = NULL,
                last_login = TO_CHAR(NOW(), 'DD Mon YYYY, HH12:MI AM'),
                updated_at = NOW()
            WHERE id = @UserId;
        ";
        await conn.ExecuteAsync(sql, new { UserId = userId });
    }

    public async Task SaveRefreshTokenAsync(string id, string userId, string tokenHash, DateTime expiresAt, string? ipAddress)
    {
        using var conn = CreateConn();
        var sql = @"
            INSERT INTO refresh_tokens (id, user_id, token_hash, expires_at, created_by_ip)
            VALUES (@Id, @UserId, @TokenHash, @ExpiresAt, @IpAddress);
        ";
        await conn.ExecuteAsync(sql, new { Id = id, UserId = userId, TokenHash = tokenHash, ExpiresAt = expiresAt, IpAddress = ipAddress });
    }

    public async Task<RefreshTokenRecord?> GetRefreshTokenRecordAsync(string tokenHash)
    {
        using var conn = CreateConn();
        var sql = @"
            SELECT id as Id, user_id as UserId, token_hash as TokenHash, 
                   expires_at as ExpiresAt, revoked_at as RevokedAt, created_at as CreatedAt,
                   created_by_ip as CreatedByIp
            FROM refresh_tokens
            WHERE token_hash = @TokenHash
            LIMIT 1;
        ";
        return await conn.QueryFirstOrDefaultAsync<RefreshTokenRecord>(sql, new { TokenHash = tokenHash });
    }

    public async Task RevokeRefreshTokenAsync(string tokenHash)
    {
        using var conn = CreateConn();
        await conn.ExecuteAsync("UPDATE refresh_tokens SET revoked_at = NOW() WHERE token_hash = @TokenHash", new { TokenHash = tokenHash });
    }

    public async Task RevokeAllUserTokensAsync(string userId)
    {
        using var conn = CreateConn();
        await conn.ExecuteAsync("UPDATE refresh_tokens SET revoked_at = NOW() WHERE user_id = @UserId AND revoked_at IS NULL", new { UserId = userId });
    }

    public async Task<Dictionary<string, object>> GetRolePermissionsAsync(string role)
    {
        using var conn = CreateConn();
        var rows = await conn.QueryAsync("SELECT module, admin_perm, COALESCE(manager_perm, '{\"view\": true, \"create\": true, \"edit\": true, \"delete\": false, \"export\": true}'::jsonb) AS manager_perm, cashier_perm, inventory_perm FROM permissions_matrix ORDER BY id");
        var result = new Dictionary<string, object>(StringComparer.OrdinalIgnoreCase);
        var normRole = role?.Trim().ToLowerInvariant() ?? "cashier";

        foreach (var row in rows)
        {
            string module = row.module;
            object perm = normRole switch
            {
                "admin" => row.admin_perm,
                "store manager" or "manager" or "storemanager" or "store_manager" => row.manager_perm,
                "inventory" or "inventory manager" => row.inventory_perm,
                _ => row.cashier_perm
            };
            result[module] = perm;
        }
        return result;
    }

    // -------------------------------------------------------------
    // WhatsApp Outbox & Retry Engine
    // -------------------------------------------------------------
    public async Task EnqueueWhatsAppMessageAsync(string? invoiceId, string mobileNumber, string messageText, IDbTransaction? tx = null, string? storeId = null)
    {
        var outboxId = $"wmsg_{DateTimeOffset.UtcNow.ToUnixTimeMilliseconds()}_{Guid.NewGuid():N}"[..32];
        var targetStoreId = string.IsNullOrWhiteSpace(storeId) ? "store_mum_01" : storeId.Trim();
        var sql = @"
            INSERT INTO whatsapp_outbox (id, store_id, recipient_mobile, invoice_id, message_text, status, attempts)
            VALUES (@Id, @StoreId, @Mobile, @InvoiceId, @Msg, 'PENDING', 0);
        ";
        var param = new { Id = outboxId, StoreId = targetStoreId, InvoiceId = invoiceId, Mobile = mobileNumber, Msg = messageText };
        if (tx != null)
        {
            await tx.Connection!.ExecuteAsync(sql, param, transaction: tx);
        }
        else
        {
            using var conn = CreateConn();
            await conn.ExecuteAsync(sql, param);
        }
    }

    public async Task<IEnumerable<WhatsAppOutboxItem>> GetPendingWhatsAppMessagesAsync(int limit = 20)
    {
        using var conn = CreateConn();
        var sql = @"
            SELECT id AS Id, store_id AS StoreId, recipient_mobile AS RecipientMobile,
                   invoice_id AS InvoiceId, message_text AS MessageText, status AS Status,
                   attempts AS Attempts, last_error AS LastError,
                   created_at AS CreatedAt, sent_at AS SentAt
            FROM whatsapp_outbox
            WHERE status = 'PENDING' AND attempts < 5
            ORDER BY created_at ASC
            LIMIT @Limit;
        ";
        return await conn.QueryAsync<WhatsAppOutboxItem>(sql, new { Limit = limit });
    }

    public async Task UpdateWhatsAppOutboxStatusAsync(string id, string status, string? error = null)
    {
        using var conn = CreateConn();
        var sql = @"
            UPDATE whatsapp_outbox
            SET status = @Status,
                attempts = attempts + 1,
                last_error = @Error,
                sent_at = CASE WHEN @Status = 'SENT' THEN NOW() ELSE sent_at END
            WHERE id = @Id;
        ";
        await conn.ExecuteAsync(sql, new { Id = id, Status = status, Error = error });
    }

    // -------------------------------------------------------------
    // Serialized Label Units Management (QR Codes)
    // -------------------------------------------------------------
    public async Task<LabelDetailDto?> GetLabelByCodeAsync(string code, string? storeId = null)
    {
        if (string.IsNullOrWhiteSpace(code)) return null;

        using var conn = CreateConn();
        var cleanCode = code.Trim();

        var sql = @"
            SELECT 
                lu.id AS label_id,
                lu.code AS label_code,
                lu.status AS label_status,
                lu.store_id AS label_store_id,
                lu.sold_invoice_id AS label_sold_invoice_id,
                p.id AS prod_id,
                p.product_number AS prod_number,
                p.name AS prod_name,
                p.cost AS prod_mrp,
                p.cost AS prod_cost,
                p.tax_percent AS prod_tax_percent,
                p.unit AS prod_unit,
                p.product_number AS prod_barcode,
                p.category_id AS prod_category_id,
                p.is_exp_date AS prod_is_exp_date,
                sb.id AS batch_id,
                sb.batch_no AS batch_no,
                sb.expiry_date AS batch_expiry_date,
                sb.qty_received AS batch_qty_received,
                sb.qty_remaining AS batch_qty_remaining,
                sb.cost_price AS batch_cost_price,
                sb.created_at AS batch_created_at
            FROM label_units lu
            JOIN products p ON lu.product_id = p.id
            LEFT JOIN stock_batches sb ON lu.batch_id = sb.id
            WHERE (lu.code = @Code OR LOWER(lu.code) = LOWER(@Code))
        ";

        if (!string.IsNullOrWhiteSpace(storeId))
        {
            sql += " AND (lu.store_id = @StoreId OR lu.store_id IS NULL)";
        }
        sql += " LIMIT 1;";

        var row = await conn.QueryFirstOrDefaultAsync(sql, new { Code = cleanCode, StoreId = storeId });
        if (row == null)
        {
            // Fallback: Check if scan is a raw product barcode or product number
            var plainProd = await conn.QueryFirstOrDefaultAsync<Product>(@"
                SELECT id as Id, product_number as ProductNumber, name as Name, cost as Mrp, cost as Cost, 
                       tax_percent as TaxPercent, unit as Unit, product_number as Barcode, stock_quantity as StockQuantity
                FROM products
                WHERE product_number = @Code 
                  AND (store_id = @StoreId OR store_id IS NULL) 
                  AND record_status = 0
                LIMIT 1",
                new { Code = cleanCode, StoreId = storeId });

            if (plainProd != null)
            {
                return new LabelDetailDto
                {
                    LabelId = "",
                    StoreId = storeId ?? "",
                    Code = cleanCode,
                    Status = "InStock",
                    Product = plainProd,
                    Batch = null,
                    ExpiryDate = null,
                    PackedDate = null
                };
            }

            return null;
        }

        DateTime expiryDt = DateTime.UtcNow.AddDays(90);
        object? expObj = (object?)row.batch_expiry_date;
        if (expObj != null)
        {
            if (expObj is DateTime dt) expiryDt = dt;
            else if (expObj is DateOnly dOnly) expiryDt = dOnly.ToDateTime(TimeOnly.MinValue);
            else if (DateTime.TryParse(expObj.ToString(), out DateTime pDt)) expiryDt = pDt;
        }

        DateTime createdDt = DateTime.UtcNow;
        object? createdObj = (object?)row.batch_created_at;
        if (createdObj != null)
        {
            if (createdObj is DateTime dt) createdDt = dt;
            else if (DateTime.TryParse(createdObj.ToString(), out DateTime pDt)) createdDt = pDt;
        }

        var batchDto = row.batch_id != null ? new StockBatchDto
        {
            Id = Convert.ToString(row.batch_id) ?? "",
            ProductId = Convert.ToString(row.prod_id) ?? "",
            StoreId = Convert.ToString(row.label_store_id) ?? "",
            BatchNo = Convert.ToString(row.batch_no) ?? "",
            ExpiryDate = expiryDt,
            QtyReceived = Convert.ToDecimal(row.batch_qty_received ?? 0m),
            QtyRemaining = Convert.ToDecimal(row.batch_qty_remaining ?? 0m),
            CostPrice = Convert.ToDecimal(row.batch_cost_price ?? 0m),
            CreatedAt = createdDt
        } : null;

        var product = new Product
        {
            Id = (string)row.prod_id,
            ProductNumber = (string)row.prod_number,
            Name = (string)row.prod_name,
            Mrp = Convert.ToDecimal(row.prod_mrp ?? 0m),
            Cost = Convert.ToDecimal(row.prod_cost ?? 0m),
            TaxPercent = Convert.ToDecimal(row.prod_tax_percent ?? 5m),
            Unit = (string)(row.prod_unit ?? "PCS"),
            Barcode = (string)(row.prod_barcode ?? row.prod_number)
        };

        return new LabelDetailDto
        {
            LabelId = (string)row.label_id,
            StoreId = (string)row.label_store_id,
            Code = (string)row.label_code,
            Status = (string)row.label_status,
            SoldInvoiceId = row.label_sold_invoice_id != null ? (string)row.label_sold_invoice_id : null,
            Product = product,
            Batch = batchDto,
            ExpiryDate = batchDto?.ExpiryDate.ToString("yyyy-MM-dd"),
            PackedDate = batchDto?.CreatedAt.ToString("yyyy-MM-dd")
        };
    }

    public async Task<(IEnumerable<dynamic> Items, int TotalCount)> GetLabelsAsync(
        string? storeId = null,
        string? grnId = null,
        string? batchId = null,
        string? productId = null,
        string? status = null,
        string? search = null,
        int page = 1,
        int pageSize = 50)
    {
        using var conn = CreateConn();
        var p = new DynamicParameters();
        var whereClauses = new List<string> { "1=1" };

        if (!string.IsNullOrWhiteSpace(storeId))
        {
            whereClauses.Add("lu.store_id = @StoreId");
            p.Add("StoreId", storeId.Trim());
        }
        if (!string.IsNullOrWhiteSpace(grnId))
        {
            whereClauses.Add("lu.grn_id = @GrnId");
            p.Add("GrnId", grnId.Trim());
        }
        if (!string.IsNullOrWhiteSpace(batchId))
        {
            whereClauses.Add("lu.batch_id = @BatchId");
            p.Add("BatchId", batchId.Trim());
        }
        if (!string.IsNullOrWhiteSpace(productId))
        {
            whereClauses.Add("lu.product_id = @ProductId");
            p.Add("ProductId", productId.Trim());
        }
        if (!string.IsNullOrWhiteSpace(status))
        {
            whereClauses.Add("lu.status = @Status");
            p.Add("Status", status.Trim());
        }
        if (!string.IsNullOrWhiteSpace(search))
        {
            whereClauses.Add("(lu.code ILIKE @Search OR p.name ILIKE @Search OR p.product_number ILIKE @Search)");
            p.Add("Search", $"%{search.Trim()}%");
        }

        var whereSql = string.Join(" AND ", whereClauses);

        var countSql = $"SELECT COUNT(*) FROM label_units lu JOIN products p ON lu.product_id = p.id WHERE {whereSql}";
        var total = await conn.ExecuteScalarAsync<int>(countSql, p);

        var offset = (Math.Max(1, page) - 1) * Math.Max(1, pageSize);
        p.Add("Offset", offset);
        p.Add("Limit", Math.Max(1, pageSize));

        var querySql = $@"
            SELECT 
                lu.id AS ""Id"",
                lu.store_id AS ""StoreId"",
                lu.product_id AS ""ProductId"",
                lu.batch_id AS ""BatchId"",
                lu.grn_id AS ""GrnId"",
                lu.code AS ""Code"",
                lu.status AS ""Status"",
                lu.sold_invoice_id AS ""SoldInvoiceId"",
                lu.created_at AS ""CreatedAt"",
                p.name AS ""ProductName"",
                p.product_number AS ""ProductNumber"",
                p.cost AS ""Mrp"",
                p.cost AS ""Cost"",
                p.tax_percent AS ""TaxPercent"",
                p.unit AS ""Unit"",
                sb.batch_no AS ""BatchNo"",
                sb.expiry_date AS ""ExpiryDate"",
                sb.created_at AS ""PackedDate""
            FROM label_units lu
            JOIN products p ON lu.product_id = p.id
            LEFT JOIN stock_batches sb ON lu.batch_id = sb.id
            WHERE {whereSql}
            ORDER BY lu.created_at DESC, lu.code ASC
            OFFSET @Offset LIMIT @Limit";

        var items = await conn.QueryAsync(querySql, p);
        return (items, total);
    }
}

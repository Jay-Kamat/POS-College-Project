using System.Text.Json;
using Dapper;
using Microsoft.Extensions.Configuration;
using PosBackend.Controllers;
using PosBackend.Data;
using PosBackend.Models;
using PosBackend.Services;
using Xunit;

namespace Backend.Tests;

// Regression tests for stock bugs found in the end-to-end QA pass: client-controlled stock
// release, the pre-deducted checkout flag, inward quantities, optional expiry, expired batches,
// over-returns and product edits.
public class StockIntegrityTests
{
    private const string StoreId = "store_mum_01";
    private readonly PosDbService _db;
    private readonly Store _store = new() { Id = StoreId, Name = "DailyMart Express (Mumbai)", State = "Maharashtra", InvoicePrefix = "INV-MUM" };

    public StockIntegrityTests()
    {
        var config = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["ConnectionStrings:DefaultConnection"] =
                    Environment.GetEnvironmentVariable("ConnectionStrings__DefaultConnection")
                    ?? "Host=localhost;Port=5432;Database=pos_billing_db;Username=postgres;Password=root;"
            })
            .Build();
        _db = new PosDbService(new NpgsqlConnectionFactory(config));
    }

    private async Task<Product> NewProductAsync(decimal stock, bool tracksExpiry = false, int? days = null, string unit = "PCS")
    {
        var id = $"test_prod_{Guid.NewGuid():N}";
        return await _db.CreateProductAsync(new Product
        {
            Id = id,
            ProductNumber = $"QA-{Guid.NewGuid():N}"[..14],
            Name = "Stock Integrity Test Item",
            Cost = 40m,
            TaxPercent = 5m,
            StockQuantity = stock,
            Unit = unit,
            IsExpDate = tracksExpiry,
            Days = days,
            StoreId = StoreId
        });
    }

    private async Task CleanupAsync(string productId, params string[] invoiceIds)
    {
        using var conn = _db.CreateConn();
        foreach (var inv in invoiceIds.Where(i => i != null))
            await conn.ExecuteAsync("DELETE FROM whatsapp_outbox WHERE invoice_id = @Id; DELETE FROM invoices WHERE id = @Id;", new { Id = inv });
        await conn.ExecuteAsync(@"
            DELETE FROM label_units WHERE product_id = @Id;
            DELETE FROM stock_holds WHERE product_id = @Id;
            DELETE FROM stock_movements WHERE product_id = @Id;
            DELETE FROM stock_batches WHERE product_id = @Id;
            DELETE FROM products WHERE id = @Id;", new { Id = productId });
    }

    private async Task<decimal> StockOfAsync(string productId) =>
        (await _db.GetProductByIdAsync(productId))!.StockQuantity;

    private static CartDto Cart(Product p, decimal qty, bool preDeducted) => new()
    {
        BucketId = "bkt_qa",
        BucketNumber = "BKT-QA",
        PaymentMode = 0,
        IsPaymentReceived = true,
        IsStockPreDeducted = preDeducted,
        Customer = new CartCustomerDto { Name = "Walk-in Customer", State = "Maharashtra" },
        Items = new List<CartLineItem> { new() { Id = p.Id, ProductId = p.Id, ProductNumber = p.ProductNumber, Name = p.Name, Quantity = qty } }
    };

    [Fact]
    public async Task Release_WithoutReserve_DoesNotCreateStock()
    {
        var p = await NewProductAsync(5m);
        try
        {
            var (_, newStock, _) = await _db.ReleaseBucketItemAsync(p.Id, 1000m, storeId: StoreId);
            Assert.Equal(5m, newStock);
            Assert.Equal(5m, await StockOfAsync(p.Id));

            // A release returns at most what was reserved
            await _db.ReserveBucketItemAsync(p.Id, 2m, storeId: StoreId);
            await _db.ReleaseBucketItemAsync(p.Id, 50m, storeId: StoreId);
            Assert.Equal(5m, await StockOfAsync(p.Id));
        }
        finally { await CleanupAsync(p.Id); }
    }

    [Fact]
    public async Task PreDeductedFlag_WithoutReserve_StillChecksAndDeductsStock()
    {
        var p = await NewProductAsync(5m);
        string? invoiceId = null;
        try
        {
            await Assert.ThrowsAsync<InsufficientStockException>(() => _db.CreateInvoiceAsync(Cart(p, 500m, preDeducted: true), _store, "qa"));
            Assert.Equal(5m, await StockOfAsync(p.Id));

            var invoice = await _db.CreateInvoiceAsync(Cart(p, 2m, preDeducted: true), _store, "qa");
            invoiceId = invoice.Id;
            Assert.Equal(3m, await StockOfAsync(p.Id));
        }
        finally { await CleanupAsync(p.Id, invoiceId!); }
    }

    [Fact]
    public async Task Checkout_RejectsNonPositiveAndFractionalPieceQuantities()
    {
        var p = await NewProductAsync(5m);
        try
        {
            await Assert.ThrowsAsync<InvalidOperationException>(() => _db.CreateInvoiceAsync(Cart(p, 0m, false), _store, "qa"));
            await Assert.ThrowsAsync<InvalidOperationException>(() => _db.CreateInvoiceAsync(Cart(p, -5m, false), _store, "qa"));
            await Assert.ThrowsAsync<InvalidOperationException>(() => _db.CreateInvoiceAsync(Cart(p, 0.5m, false), _store, "qa"));
            Assert.Equal(5m, await StockOfAsync(p.Id));
        }
        finally { await CleanupAsync(p.Id); }
    }

    [Fact]
    public async Task Checkout_NeverSellsExpiredBatches()
    {
        var p = await NewProductAsync(0m, tracksExpiry: true, days: 10);
        try
        {
            using (var conn = _db.CreateConn())
            {
                await conn.ExecuteAsync(@"
                    INSERT INTO stock_batches (id, product_id, store_id, batch_no, expiry_date, qty_received, qty_remaining)
                    VALUES (@Id, @ProdId, @StoreId, 'B-EXPIRED', CURRENT_DATE - 3, 4, 4);
                    UPDATE products SET stock_quantity = 4 WHERE id = @ProdId;",
                    new { Id = $"bat_qa_{Guid.NewGuid():N}", ProdId = p.Id, StoreId });
            }

            var ex = await Assert.ThrowsAsync<InvalidOperationException>(() => _db.CreateInvoiceAsync(Cart(p, 1m, false), _store, "qa"));
            Assert.Contains("past expiry", ex.Message);
            Assert.Equal(4m, await StockOfAsync(p.Id));
        }
        finally { await CleanupAsync(p.Id); }
    }

    [Fact]
    public async Task Inward_UsesReceivedQty_AndSkipsExpiryForNonPerishables()
    {
        var p = await NewProductAsync(0m, tracksExpiry: false);
        string? grnId = null;
        try
        {
            // UI shape: OrderedQty comes before ReceivedQty, and a client expiry is sent anyway
            using var doc = JsonDocument.Parse(JsonSerializer.Serialize(new
            {
                VendorId = "vnd_01",
                IsPoAvailable = false,
                Items = new[] { new { ProductId = p.Id, ProductName = p.Name, OrderedQty = 10, ReceivedQty = 8, Rate = 20, ExpiryDate = "2099-01-01" } }
            }));
            var res = await _db.CreateMaterialInwardAsync(doc.RootElement, StoreId, "qa");
            grnId = (string)res.Id;

            Assert.Equal(8m, await StockOfAsync(p.Id));
            using var conn = _db.CreateConn();
            var expiries = (await conn.QueryAsync<DateTime?>("SELECT expiry_date FROM stock_batches WHERE product_id = @Id", new { p.Id })).ToList();
            Assert.Single(expiries);
            Assert.Null(expiries[0]);
            Assert.Equal(8, await conn.ExecuteScalarAsync<int>("SELECT COUNT(*) FROM label_units WHERE product_id = @Id", new { p.Id }));
        }
        finally
        {
            await CleanupAsync(p.Id);
            if (grnId != null)
            {
                using var conn = _db.CreateConn();
                await conn.ExecuteAsync("DELETE FROM material_inward WHERE id = @Id", new { Id = grnId });
            }
        }
    }

    [Fact]
    public async Task Return_MoreThanInStock_IsRejected()
    {
        var p = await NewProductAsync(2m);
        try
        {
            using var doc = JsonDocument.Parse(JsonSerializer.Serialize(new
            {
                vendorId = "vnd_01",
                items = new[] { new { productId = p.Id, quantity = 9999, rate = 10 } }
            }));
            await Assert.ThrowsAsync<InvalidOperationException>(() => (Task)_db.CreateMaterialReturnAsync(doc.RootElement, StoreId, "qa"));
            Assert.Equal(2m, await StockOfAsync(p.Id));
        }
        finally { await CleanupAsync(p.Id); }
    }

    [Fact]
    public async Task Return_WithMoreLabelsThanUnits_IsRejected()
    {
        var p = await NewProductAsync(3m);
        try
        {
            using var doc = JsonDocument.Parse(JsonSerializer.Serialize(new
            {
                vendorId = "vnd_01",
                items = new[] { new { productId = p.Id, quantity = 1, labelCodes = new[] { "QA-L1", "QA-L2", "QA-L3" } } }
            }));
            await Assert.ThrowsAsync<InvalidOperationException>(() => (Task)_db.CreateMaterialReturnAsync(doc.RootElement, StoreId, "qa"));
            Assert.Equal(3m, await StockOfAsync(p.Id));
        }
        finally { await CleanupAsync(p.Id); }
    }

    [Fact]
    public async Task ProductEdit_DoesNotChangeStock_AndClearsExpiryWhenTrackingStops()
    {
        var p = await NewProductAsync(7m, tracksExpiry: true, days: 30);
        try
        {
            p.Name = "Renamed QA Item";
            p.StockQuantity = 50m;
            p.IsExpDate = false;
            await _db.UpdateProductAsync(p.Id, p);

            Assert.Equal(7m, await StockOfAsync(p.Id));
            using var conn = _db.CreateConn();
            var withExpiry = await conn.ExecuteScalarAsync<int>(
                "SELECT COUNT(*) FROM stock_batches WHERE product_id = @Id AND expiry_date IS NOT NULL", new { p.Id });
            Assert.Equal(0, withExpiry);
        }
        finally { await CleanupAsync(p.Id); }
    }

    [Fact]
    public async Task PartialProductUpdate_KeepsExpiryTracking()
    {
        var p = await NewProductAsync(3m, tracksExpiry: true, days: 20);
        try
        {
            // A body without the flag (as a rename-only client would send) leaves it unchanged
            await _db.UpdateProductAsync(p.Id, new Product { Name = "Renamed Perishable" });
            var after = await _db.GetProductByIdAsync(p.Id);
            Assert.True(after!.IsExpDate);
            Assert.Equal(20, after.Days);
            using var conn = _db.CreateConn();
            Assert.Equal(1, await conn.ExecuteScalarAsync<int>(
                "SELECT COUNT(*) FROM stock_batches WHERE product_id = @Id AND expiry_date IS NOT NULL", new { p.Id }));
        }
        finally { await CleanupAsync(p.Id); }
    }

    [Fact]
    public async Task Checkout_RejectsUnknownLabel_AndReserveRejectsIt()
    {
        var p = await NewProductAsync(5m);
        try
        {
            var cart = Cart(p, 1m, false);
            cart.Items[0].LabelCode = "NO-SUCH-LABEL-QA";
            await Assert.ThrowsAsync<InvalidOperationException>(() => _db.CreateInvoiceAsync(cart, _store, "qa"));

            var (ok, stock, _) = await _db.ReserveBucketItemAsync(p.Id, 1m, labelCode: "NO-SUCH-LABEL-QA", storeId: StoreId);
            Assert.False(ok);
            Assert.Equal(5m, stock);
            Assert.Equal(5m, await StockOfAsync(p.Id));
        }
        finally { await CleanupAsync(p.Id); }
    }

    [Fact]
    public async Task Checkout_TreatsBatchExpiringTodayAsExpired()
    {
        var p = await NewProductAsync(0m, tracksExpiry: true, days: 5);
        try
        {
            using (var conn = _db.CreateConn())
            {
                await conn.ExecuteAsync(@"
                    INSERT INTO stock_batches (id, product_id, store_id, batch_no, expiry_date, qty_received, qty_remaining)
                    VALUES (@Id, @ProdId, @StoreId, 'B-TODAY', CURRENT_DATE, 2, 2);
                    UPDATE products SET stock_quantity = 2 WHERE id = @ProdId;",
                    new { Id = $"bat_qa_{Guid.NewGuid():N}", ProdId = p.Id, StoreId });
            }
            await Assert.ThrowsAsync<InvalidOperationException>(() => _db.CreateInvoiceAsync(Cart(p, 1m, false), _store, "qa"));
        }
        finally { await CleanupAsync(p.Id); }
    }

    [Fact]
    public async Task DeleteStore_SoftDeletes_AndRefusesWhileInUse()
    {
        var storeId = $"store_qa_{Guid.NewGuid():N}"[..24];
        var userId = $"usr_qa_{Guid.NewGuid():N}"[..20];
        using var conn = _db.CreateConn();
        await conn.ExecuteAsync(
            @"INSERT INTO stores (id, name, address, mobile_number, email, state, record_status)
              VALUES (@Id, 'QA Branch', 'QA Street', '9000000000', 'qa-branch@qa.test', 'Maharashtra', 0)", new { Id = storeId });
        try
        {
            // A user still assigned to the branch blocks the delete
            await conn.ExecuteAsync(
                @"INSERT INTO users (id, name, email, password_hash, role, store_id, record_status)
                  VALUES (@Id, 'QA User', @Email, 'x', 'Cashier', @StoreId, 0)",
                new { Id = userId, Email = $"{userId}@qa.test", StoreId = storeId });
            var (found, error) = await _db.DeleteStoreAsync(storeId);
            Assert.True(found);
            Assert.Contains("user", error);

            await conn.ExecuteAsync("UPDATE users SET record_status = 1 WHERE id = @Id", new { Id = userId });
            (found, error) = await _db.DeleteStoreAsync(storeId);
            Assert.True(found);
            Assert.Null(error);
            Assert.Equal(1, await conn.ExecuteScalarAsync<int>("SELECT record_status FROM stores WHERE id = @Id", new { Id = storeId }));
            Assert.DoesNotContain(await _db.GetStoresAsync(), s => s.Id == storeId);

            // Already deleted: not found
            (found, _) = await _db.DeleteStoreAsync(storeId);
            Assert.False(found);
        }
        finally
        {
            await conn.ExecuteAsync("DELETE FROM users WHERE id = @Id", new { Id = userId });
            await conn.ExecuteAsync("DELETE FROM stores WHERE id = @Id", new { Id = storeId });
        }
    }

    [Theory]
    [InlineData("Sent", "Received", true)]
    [InlineData("Sent", "Cancelled", true)]
    [InlineData("Partially Received", "Received", true)]
    [InlineData("Received", "Received", true)]
    [InlineData("Received", "Sent", false)]
    [InlineData("Cancelled", "Sent", false)]
    [InlineData("Sent", "Bogus", false)]
    public void PurchaseOrder_StatusTransitions(string from, string to, bool allowed) =>
        Assert.Equal(allowed, PurchaseOrdersController.IsAllowedPoTransition(from, to));
}

using System.Data;
using Dapper;
using Microsoft.Extensions.Configuration;
using PosBackend.Data;
using PosBackend.Models;
using PosBackend.Services;
using Xunit;

namespace Backend.Tests;

public class PostgreSqlIntegrationTests
{
    private readonly PosDbService _db;
    private readonly Store _activeStore;

    public PostgreSqlIntegrationTests()
    {
        var config = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["ConnectionStrings:DefaultConnection"] = "Host=localhost;Port=5432;Database=pos_billing_db;Username=postgres;Password=root;Include Error Detail=true"
            })
            .Build();

        var factory = new NpgsqlConnectionFactory(config);
        _db = new PosDbService(factory);
        _activeStore = new Store
        {
            Id = "store_mum_01",
            Name = "DailyMart Express (Mumbai)",
            State = "Maharashtra",
            InvoicePrefix = "INV-MUM"
        };
    }

    [Fact]
    public async Task Can_Connect_And_Fetch_Products_And_Stores()
    {
        var products = await _db.GetProductsAsync(null, null, _activeStore.Id);
        var stores = await _db.GetStoresAsync();

        Assert.NotNull(products);
        Assert.NotNull(stores);
        Assert.NotEmpty(stores);
    }

    [Fact]
    public async Task Checkout_Deducts_Stock_And_Cancel_Restores_Stock_Atomically()
    {
        // 1. Setup isolated test product
        var testProdId = $"test_prod_{Guid.NewGuid():N}";
        var testBatchId = $"batch_test_{Guid.NewGuid():N}";
        decimal initialStock = 5m;

        var product = new Product
        {
            Id = testProdId,
            ProductNumber = $"TP-{DateTime.UtcNow.Ticks % 100000}",
            Name = "Automated Test Milk 1L",
            Cost = 50m,
            TaxPercent = 5m,
            Unit = "LTR",
            StockQuantity = initialStock,
            Days = 10,
            IsExpDate = true,
            StoreId = _activeStore.Id,
            RecordStatus = 0
        };

        var created = await _db.CreateProductAsync(product);
        testProdId = created.Id;

        // Add initial stock batch
        using (var conn = _db.CreateConn())
        {
            await conn.ExecuteAsync(@"
                INSERT INTO stock_batches (id, product_id, store_id, batch_no, expiry_date, qty_received, qty_remaining)
                VALUES (@Id, @ProdId, @StoreId, 'BATCH-TEST-01', CURRENT_DATE + INTERVAL '10 days', @Qty, @Qty);",
                new { Id = testBatchId, ProdId = testProdId, StoreId = _activeStore.Id, Qty = initialStock });
        }

        // 2. Perform checkout of 2 units
        var cart = new CartDto
        {
            Customer = new CartCustomerDto { Name = "Test Buyer", MobileNumber = "9999900001", State = "Maharashtra" },
            PaymentMode = 0,
            Items = new List<CartLineItem>
            {
                new()
                {
                    Id = testProdId,
                    ProductNumber = product.ProductNumber,
                    Name = product.Name,
                    Cost = 50m,
                    Rate = 60m,
                    TaxPercent = 5m,
                    Unit = "LTR",
                    Quantity = 2m
                }
            }
        };

        var invoice = await _db.CreateInvoiceAsync(cart, _activeStore, "test_cashier");
        Assert.NotNull(invoice);
        Assert.Equal(0, invoice.RecordStatus);

        // Check stock is now 3m
        var afterCheckout = await _db.GetProductByIdAsync(testProdId);
        Assert.NotNull(afterCheckout);
        Assert.Equal(3m, afterCheckout.StockQuantity);

        // 3. Cancel the invoice
        var cancelResult = await _db.CancelInvoiceAsync(invoice.Id, "Customer changed mind", "test_admin");
        Assert.NotNull(cancelResult);
        Assert.Equal(1, cancelResult.RecordStatus);

        // Check stock is restored to 5m
        var afterCancel = await _db.GetProductByIdAsync(testProdId);
        Assert.NotNull(afterCancel);
        Assert.Equal(5m, afterCancel.StockQuantity);

        // Clean up test data
        using (var conn = _db.CreateConn())
        {
            await conn.ExecuteAsync(@"
                DELETE FROM whatsapp_outbox WHERE invoice_id = @InvId;
                DELETE FROM invoices WHERE id = @InvId;
                DELETE FROM stock_movements WHERE product_id = @ProdId;
                DELETE FROM stock_batches WHERE product_id = @ProdId;
                DELETE FROM products WHERE id = @ProdId;",
                new { InvId = invoice.Id, ProdId = testProdId });
        }
    }

    [Theory]
    [InlineData(0)]
    [InlineData(-3)]
    public async Task Checkout_Rejects_Zero_Or_Negative_Quantity(int quantity)
    {
        var products = await _db.GetProductsAsync(null, null, _activeStore.Id);
        var product = products.First(p => p.StockQuantity > 0);

        var cart = new CartDto
        {
            Customer = new CartCustomerDto { Name = "Quantity Tester", MobileNumber = "9999900003" },
            PaymentMode = 0,
            Items = new List<CartLineItem>
            {
                new() { Id = product.Id, ProductNumber = product.ProductNumber, Name = product.Name, Unit = product.Unit, Quantity = quantity }
            }
        };

        var ex = await Assert.ThrowsAsync<InvalidOperationException>(() =>
            _db.CreateInvoiceAsync(cart, _activeStore, "test_cashier")
        );
        Assert.Contains("more than zero", ex.Message);
    }

    [Fact]
    public async Task Checkout_Throws_409_InsufficientStockException_When_Stock_Is_Short()
    {
        var testProdId = $"test_short_{Guid.NewGuid():N}";
        var product = new Product
        {
            Id = testProdId,
            ProductNumber = $"TP-SHORT-{DateTime.UtcNow.Ticks % 100000}",
            Name = "Low Stock Test Item",
            Cost = 10m,
            TaxPercent = 0m,
            Unit = "PCS",
            StockQuantity = 1m,
            StoreId = _activeStore.Id,
            RecordStatus = 0
        };
        var created = await _db.CreateProductAsync(product);
        testProdId = created.Id;

        var cart = new CartDto
        {
            Customer = new CartCustomerDto { Name = "Short Stock Tester", MobileNumber = "9999900002" },
            PaymentMode = 0,
            Items = new List<CartLineItem>
            {
                new()
                {
                    Id = testProdId,
                    ProductNumber = product.ProductNumber,
                    Name = product.Name,
                    Cost = 10m,
                    Rate = 15m,
                    TaxPercent = 0m,
                    Unit = "PCS",
                    Quantity = 5m // Requests 5 when only 1 is available
                }
            }
        };

        await Assert.ThrowsAsync<InsufficientStockException>(() =>
            _db.CreateInvoiceAsync(cart, _activeStore, "test_cashier")
        );

        // Clean up
        using (var conn = _db.CreateConn())
        {
            await conn.ExecuteAsync("DELETE FROM products WHERE id = @Id;", new { Id = testProdId });
        }
    }

    [Fact]
    public async Task Concurrent_Checkout_Of_Last_Unit_Allows_Exactly_One_Success()
    {
        // Setup a product with exactly 1 unit in stock
        var testProdId = $"test_concurrent_{Guid.NewGuid():N}";
        var batchId = $"batch_conc_{Guid.NewGuid():N}";

        var product = new Product
        {
            Id = testProdId,
            ProductNumber = $"TP-CONC-{DateTime.UtcNow.Ticks % 100000}",
            Name = "Exclusive Single Unit",
            Cost = 100m,
            TaxPercent = 0m,
            Unit = "PCS",
            StockQuantity = 1m,
            StoreId = _activeStore.Id,
            RecordStatus = 0
        };
        var created = await _db.CreateProductAsync(product);
        testProdId = created.Id;

        using (var conn = _db.CreateConn())
        {
            await conn.ExecuteAsync(@"
                INSERT INTO stock_batches (id, product_id, store_id, batch_no, expiry_date, qty_received, qty_remaining)
                VALUES (@Id, @ProdId, @StoreId, 'BATCH-SINGLE-01', CURRENT_DATE + INTERVAL '30 days', 1, 1);",
                new { Id = batchId, ProdId = testProdId, StoreId = _activeStore.Id });
        }

        var cart1 = new CartDto
        {
            Customer = new CartCustomerDto { Name = "Concurrent User 1", MobileNumber = "9999900011" },
            PaymentMode = 0,
            Items = new List<CartLineItem>
            {
                new() { Id = testProdId, ProductNumber = product.ProductNumber, Name = product.Name, Cost = 100m, Rate = 120m, TaxPercent = 0m, Unit = "PCS", Quantity = 1m }
            }
        };

        var cart2 = new CartDto
        {
            Customer = new CartCustomerDto { Name = "Concurrent User 2", MobileNumber = "9999900022" },
            PaymentMode = 0,
            Items = new List<CartLineItem>
            {
                new() { Id = testProdId, ProductNumber = product.ProductNumber, Name = product.Name, Cost = 100m, Rate = 120m, TaxPercent = 0m, Unit = "PCS", Quantity = 1m }
            }
        };

        // Fire both checkout requests concurrently
        var task1 = Task.Run(async () =>
        {
            try
            {
                var inv = await _db.CreateInvoiceAsync(cart1, _activeStore, "cashier1");
                return new CheckoutResult { Success = true, Invoice = inv };
            }
            catch (Exception ex)
            {
                return new CheckoutResult { Success = false, Error = ex };
            }
        });

        var task2 = Task.Run(async () =>
        {
            try
            {
                var inv = await _db.CreateInvoiceAsync(cart2, _activeStore, "cashier2");
                return new CheckoutResult { Success = true, Invoice = inv };
            }
            catch (Exception ex)
            {
                return new CheckoutResult { Success = false, Error = ex };
            }
        });

        var results = await Task.WhenAll(task1, task2);

        int successes = results.Count(r => r.Success);
        int failures = results.Count(r => !r.Success && r.Error is InsufficientStockException);

        // Exactly one must succeed, and exactly one must fail with InsufficientStockException!
        Assert.Equal(1, successes);
        Assert.Equal(1, failures);

        // Final stock must be exactly 0
        var finalProduct = await _db.GetProductByIdAsync(testProdId);
        Assert.NotNull(finalProduct);
        Assert.Equal(0m, finalProduct.StockQuantity);

        // Clean up
        var winningInvoice = results.FirstOrDefault(r => r.Success)?.Invoice;
        using (var conn = _db.CreateConn())
        {
            await conn.ExecuteAsync(@"
                DELETE FROM whatsapp_outbox WHERE invoice_id = @InvId;
                DELETE FROM invoices WHERE id = @InvId;
                DELETE FROM stock_movements WHERE product_id = @ProdId;
                DELETE FROM stock_batches WHERE product_id = @ProdId;
                DELETE FROM products WHERE id = @ProdId;",
                new { InvId = winningInvoice?.Id ?? "", ProdId = testProdId });
        }
    }

    [Fact]
    public async Task BucketItem_Reserve_And_Release_Adjusts_Product_Stock()
    {
        var testProdId = $"test_prod_{Guid.NewGuid():N}";
        var product = new Product
        {
            Id = testProdId,
            ProductNumber = $"TP-{DateTime.UtcNow.Ticks % 100000}",
            Name = "Bucket Reserve Test Item",
            Cost = 100m,
            TaxPercent = 5m,
            StockQuantity = 10m,
            Unit = "PCS",
            StoreId = _activeStore.Id
        };
        var created = await _db.CreateProductAsync(product);
        testProdId = created.Id;

        try
        {
            // 1. Reserve 3 items into bucket
            var (reserveSuccess, newStock, _) = await _db.ReserveBucketItemAsync(testProdId, 3m, storeId: _activeStore.Id);
            Assert.True(reserveSuccess);
            Assert.Equal(7m, newStock);

            var pAfterReserve = await _db.GetProductByIdAsync(testProdId);
            Assert.Equal(7m, pAfterReserve?.StockQuantity);

            // 2. Release 1 item back from bucket
            var (releaseSuccess, stockAfterRelease, _) = await _db.ReleaseBucketItemAsync(testProdId, 1m, storeId: _activeStore.Id);
            Assert.True(releaseSuccess);
            Assert.Equal(8m, stockAfterRelease);

            var pAfterRelease = await _db.GetProductByIdAsync(testProdId);
            Assert.Equal(8m, pAfterRelease?.StockQuantity);
        }
        finally
        {
            using var conn = _db.CreateConn();
            await conn.ExecuteAsync("DELETE FROM products WHERE id = @Id", new { Id = testProdId });
        }
    }

    [Fact]
    public async Task Bucket_Hold_And_Discard_Restores_Stock_Correctly()
    {
        var testProdId = $"test_prod_{Guid.NewGuid():N}";
        var product = new Product
        {
            Id = testProdId,
            ProductNumber = $"TP-{DateTime.UtcNow.Ticks % 100000}",
            Name = "Bucket Discard Revert Item",
            Cost = 50m,
            TaxPercent = 5m,
            StockQuantity = 5m,
            Unit = "PCS",
            StoreId = _activeStore.Id
        };
        var created = await _db.CreateProductAsync(product);
        testProdId = created.Id;

        var bucketId = $"bkt_test_{Guid.NewGuid():N}";
        try
        {
            // Reserve 2 items
            await _db.ReserveBucketItemAsync(testProdId, 2m, storeId: _activeStore.Id);

            var pAfterReserve = await _db.GetProductByIdAsync(testProdId);
            Assert.Equal(3m, pAfterReserve?.StockQuantity);

            // Save staged bucket
            var cartData = new
            {
                bucketId = bucketId,
                items = new[]
                {
                    new { id = testProdId, productId = testProdId, name = product.Name, quantity = 2m, rate = 50m }
                }
            };
            var cartDataJson = System.Text.Json.JsonSerializer.Serialize(cartData);
            using var doc = System.Text.Json.JsonDocument.Parse(System.Text.Json.JsonSerializer.Serialize(new
            {
                id = bucketId,
                bucketNumber = "BKT-TEST",
                customerName = "Test Customer",
                itemsCount = 1,
                total = 105m,
                cartData = System.Text.Json.JsonSerializer.Deserialize<object>(cartDataJson),
                storeId = _activeStore.Id
            }));

            await _db.SaveBucketAsync(doc.RootElement, _activeStore.Id);

            // Delete bucket with revertStock = true
            var deleted = await _db.DeleteBucketAsync(bucketId, revertStock: true, storeId: _activeStore.Id);
            Assert.True(deleted);

            // Stock must be restored to original 5m!
            var pRestored = await _db.GetProductByIdAsync(testProdId);
            Assert.Equal(5m, pRestored?.StockQuantity);
        }
        finally
        {
            using var conn = _db.CreateConn();
            await conn.ExecuteAsync("DELETE FROM staged_buckets WHERE id = @BId", new { BId = bucketId });
            await conn.ExecuteAsync("DELETE FROM products WHERE id = @Id", new { Id = testProdId });
        }
    }

    [Fact]
    public async Task PreDeducted_Checkout_Does_Not_Double_Deduct_Stock()
    {
        var testProdId = $"test_prod_{Guid.NewGuid():N}";
        var testBatchId = $"batch_test_{Guid.NewGuid():N}";
        var product = new Product
        {
            Id = testProdId,
            ProductNumber = $"TP-{DateTime.UtcNow.Ticks % 100000}",
            Name = "PreDeducted Checkout Test Item",
            Cost = 50m,
            TaxPercent = 5m,
            StockQuantity = 5m,
            Unit = "PCS",
            StoreId = _activeStore.Id
        };
        var created = await _db.CreateProductAsync(product);
        testProdId = created.Id;

        using (var conn = _db.CreateConn())
        {
            await conn.ExecuteAsync(@"
                INSERT INTO stock_batches (id, product_id, store_id, batch_no, expiry_date, qty_received, qty_remaining)
                VALUES (@Id, @ProdId, @StoreId, 'B-PREDEDUCT', NOW() + INTERVAL '30 days', 5.0, 5.0)",
                new { Id = testBatchId, ProdId = testProdId, StoreId = _activeStore.Id });
        }

        string? createdInvId = null;
        try
        {
            // 1. Reserve 2 items into bucket
            var (reserveSuccess, newStock, _) = await _db.ReserveBucketItemAsync(testProdId, 2m, storeId: _activeStore.Id);
            Assert.True(reserveSuccess);
            Assert.Equal(3m, newStock);

            // 2. Perform checkout with IsStockPreDeducted = true
            var cart = new CartDto
            {
                BucketId = "bkt_test_prededuct",
                BucketNumber = "BKT-PRE",
                PaymentMode = 0,
                IsPaymentReceived = true,
                IsStockPreDeducted = true,
                Customer = new CartCustomerDto { Name = "Walk-in Customer", State = "Maharashtra" },
                Items = new List<CartLineItem>
                {
                    new CartLineItem
                    {
                        Id = testProdId,
                        ProductId = testProdId,
                        ProductNumber = product.ProductNumber,
                        Name = product.Name,
                        Rate = 50m,
                        Quantity = 2m,
                        TaxPercent = 5m
                    }
                }
            };

            var invoice = await _db.CreateInvoiceAsync(cart, _activeStore, "cashier");
            createdInvId = invoice.Id;
            Assert.NotNull(invoice);

            // 3. Stock must REMAIN 3m (not 1m)!
            var finalProduct = await _db.GetProductByIdAsync(testProdId);
            Assert.Equal(3m, finalProduct?.StockQuantity);
        }
        finally
        {
            using var conn = _db.CreateConn();
            if (createdInvId != null)
            {
                await conn.ExecuteAsync("DELETE FROM whatsapp_outbox WHERE invoice_id = @InvId; DELETE FROM invoices WHERE id = @InvId;", new { InvId = createdInvId });
            }
            await conn.ExecuteAsync(@"
                DELETE FROM stock_movements WHERE product_id = @ProdId;
                DELETE FROM stock_batches WHERE product_id = @ProdId;
                DELETE FROM products WHERE id = @ProdId;",
                new { ProdId = testProdId });
        }
    }

    [Fact]
    public async Task Release_Cannot_Raise_Stock_Beyond_What_A_Cart_Holds()
    {
        var product = await CreateHoldTestProductAsync("Release Cap Test Item", 5m);
        try
        {
            // Nothing held: a release must not add stock
            var (_, stockAfterBogus, _) = await _db.ReleaseBucketItemAsync(product.Id, 50m, storeId: _activeStore.Id);
            Assert.Equal(5m, stockAfterBogus);

            // Hold 2, then try to release 10: only the 2 held go back
            var (ok, held, _) = await _db.ReserveBucketItemAsync(product.Id, 2m, storeId: _activeStore.Id);
            Assert.True(ok);
            Assert.Equal(3m, held);
            var (_, stockAfterRelease, _) = await _db.ReleaseBucketItemAsync(product.Id, 10m, storeId: _activeStore.Id);
            Assert.Equal(5m, stockAfterRelease);

            // Release-all with nothing held left changes nothing
            await _db.ReleaseBucketItemsAsync(new List<CartLineItem> { new CartLineItem { Id = product.Id, Quantity = 20m } }, _activeStore.Id);
            Assert.Equal(5m, (await _db.GetProductByIdAsync(product.Id))?.StockQuantity);
        }
        finally
        {
            await CleanupHoldTestProductAsync(product.Id, null);
        }
    }

    [Fact]
    public async Task PreDeducted_Flag_Without_A_Hold_Still_Checks_And_Deducts_Stock()
    {
        var product = await CreateHoldTestProductAsync("Flag Bypass Test Item", 5m);
        string? invId = null;
        try
        {
            CartDto MakeCart(decimal qty) => new CartDto
            {
                BucketId = "bkt_test_flag",
                BucketNumber = "BKT-FLAG",
                PaymentMode = 0,
                IsPaymentReceived = true,
                IsStockPreDeducted = true,
                Customer = new CartCustomerDto { Name = "Walk-in Customer", State = "Maharashtra" },
                Items = new List<CartLineItem>
                {
                    new CartLineItem { Id = product.Id, ProductId = product.Id, ProductNumber = product.ProductNumber, Name = product.Name, Rate = 50m, Quantity = qty, TaxPercent = 5m }
                }
            };

            // Claiming pre-deduction must not allow selling more than the shelf has
            await Assert.ThrowsAsync<InsufficientStockException>(() => _db.CreateInvoiceAsync(MakeCart(6m), _activeStore, "cashier"));
            Assert.Equal(5m, (await _db.GetProductByIdAsync(product.Id))?.StockQuantity);

            // And a sale with nothing held takes stock off the shelf
            var inv = await _db.CreateInvoiceAsync(MakeCart(2m), _activeStore, "cashier");
            invId = inv.Id;
            Assert.Equal(3m, (await _db.GetProductByIdAsync(product.Id))?.StockQuantity);
        }
        finally
        {
            await CleanupHoldTestProductAsync(product.Id, invId);
        }
    }

    [Fact]
    public async Task Checkout_Uses_Held_Stock_First_Then_The_Shelf()
    {
        var product = await CreateHoldTestProductAsync("Partial Hold Test Item", 5m);
        string? invId = null;
        try
        {
            // Hold 1, then sell 3: 1 comes from the hold and 2 from the shelf
            var (ok, _, _) = await _db.ReserveBucketItemAsync(product.Id, 1m, storeId: _activeStore.Id);
            Assert.True(ok);
            var cart = new CartDto
            {
                BucketId = "bkt_test_partial",
                BucketNumber = "BKT-PART",
                PaymentMode = 0,
                IsPaymentReceived = true,
                IsStockPreDeducted = true,
                Customer = new CartCustomerDto { Name = "Walk-in Customer", State = "Maharashtra" },
                Items = new List<CartLineItem>
                {
                    new CartLineItem { Id = product.Id, ProductId = product.Id, ProductNumber = product.ProductNumber, Name = product.Name, Rate = 50m, Quantity = 3m, TaxPercent = 5m }
                }
            };
            var inv = await _db.CreateInvoiceAsync(cart, _activeStore, "cashier");
            invId = inv.Id;
            Assert.Equal(2m, (await _db.GetProductByIdAsync(product.Id))?.StockQuantity);

            // The hold was used up by the sale, so a later release adds nothing
            var (_, afterRelease, _) = await _db.ReleaseBucketItemAsync(product.Id, 1m, storeId: _activeStore.Id);
            Assert.Equal(2m, afterRelease);
        }
        finally
        {
            await CleanupHoldTestProductAsync(product.Id, invId);
        }
    }

    private async Task<Product> CreateHoldTestProductAsync(string name, decimal stock)
    {
        var product = new Product
        {
            Id = $"test_prod_{Guid.NewGuid():N}",
            ProductNumber = $"TH-{Guid.NewGuid():N}"[..12],
            Name = name,
            Cost = 50m,
            TaxPercent = 5m,
            StockQuantity = stock,
            Unit = "PCS",
            StoreId = _activeStore.Id
        };
        var created = await _db.CreateProductAsync(product);
        product.Id = created.Id;
        return product;
    }

    private async Task CleanupHoldTestProductAsync(string productId, string? invoiceId)
    {
        using var conn = _db.CreateConn();
        if (invoiceId != null)
        {
            await conn.ExecuteAsync("DELETE FROM whatsapp_outbox WHERE invoice_id = @InvId; DELETE FROM invoices WHERE id = @InvId;", new { InvId = invoiceId });
        }
        await conn.ExecuteAsync(@"
            DELETE FROM stock_holds WHERE product_id = @ProdId;
            DELETE FROM stock_movements WHERE product_id = @ProdId;
            DELETE FROM stock_batches WHERE product_id = @ProdId;
            DELETE FROM products WHERE id = @ProdId;",
            new { ProdId = productId });
    }

    private class CheckoutResult
    {
        public bool Success { get; set; }
        public Invoice? Invoice { get; set; }
        public Exception? Error { get; set; }
    }
}

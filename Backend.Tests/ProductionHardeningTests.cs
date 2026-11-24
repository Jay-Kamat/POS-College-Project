using Dapper;
using Microsoft.Extensions.Configuration;
using PosBackend.Data;
using PosBackend.Services;
using Xunit;

namespace Backend.Tests;

public class ProductionHardeningTests
{
    private static PosDbService CreateDbService()
    {
        var config = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["ConnectionStrings:DefaultConnection"] =
                    Environment.GetEnvironmentVariable("ConnectionStrings__DefaultConnection")
                    ?? "Host=localhost;Port=5432;Database=pos_billing_db;Username=postgres;Password=root;"
            })
            .Build();

        return new PosDbService(new NpgsqlConnectionFactory(config));
    }

    [Fact]
    public async Task WhatsAppOutbox_Enqueue_Fetch_And_Update_UseCanonicalColumns()
    {
        var db = CreateDbService();
        var marker = $"TEST_MSG_{Guid.NewGuid():N}";
        string? createdId = null;

        try
        {
            await db.EnqueueWhatsAppMessageAsync(null, "919999988888", marker, null, "store_mum_01");
            var pending = (await db.GetPendingWhatsAppMessagesAsync(100)).ToList();
            var match = pending.FirstOrDefault(x => x.MessageText == marker);

            Assert.NotNull(match);
            createdId = match!.Id;
            Assert.False(string.IsNullOrWhiteSpace(createdId));
            Assert.Equal("919999988888", match.RecipientMobile);
            Assert.Equal("store_mum_01", match.StoreId);
            Assert.Equal("PENDING", match.Status);

            await db.UpdateWhatsAppOutboxStatusAsync(createdId, "SENT", null);

            using var conn = db.CreateConn();
            var updated = await conn.QueryFirstOrDefaultAsync(
                "SELECT status, attempts, sent_at FROM whatsapp_outbox WHERE id = @Id",
                new { Id = createdId });

            Assert.NotNull(updated);
            Assert.Equal("SENT", (string)updated!.status);
            Assert.Equal(1, (int)updated.attempts);
            Assert.NotNull(updated.sent_at);
        }
        finally
        {
            if (!string.IsNullOrWhiteSpace(createdId))
            {
                using var conn = db.CreateConn();
                await conn.ExecuteAsync("DELETE FROM whatsapp_outbox WHERE id = @Id", new { Id = createdId });
            }
        }
    }

    [Fact]
    public async Task UpdatePermissionAsync_ValidatesRoleAndActionAllowlists()
    {
        var db = CreateDbService();

        await Assert.ThrowsAsync<ArgumentException>(() =>
            db.UpdatePermissionAsync("Dashboard", "superhacker", "view", true));

        await Assert.ThrowsAsync<ArgumentException>(() =>
            db.UpdatePermissionAsync("Dashboard", "cashier", "view']); DROP TABLE users; --", true));

        var ok = await db.UpdatePermissionAsync("Dashboard", "manager", "view", true);
        Assert.True(ok);
    }

    [Fact]
    public async Task GetStoreProfile_And_VendorSalesReport_ExecuteCleanly()
    {
        var db = CreateDbService();

        var blr = await db.GetStoreProfileAsync("store_blr_03");
        Assert.Equal("Karnataka", blr.State);

        var report = (await db.GetVendorWiseSalesReportAsync("store_mum_01")).ToList();
        Assert.NotEmpty(report);

        var inv = await db.GetInvoiceByIdAsync("inv_101");
        Assert.NotNull(inv);
        Assert.NotNull(inv!.Store);
        Assert.Equal(inv.StoreId, inv.Store!.Id);
    }
}

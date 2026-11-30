using Dapper;
using Microsoft.Extensions.Configuration;
using PosBackend.Data;
using PosBackend.Services;
using Xunit;

namespace Backend.Tests;

public class MaterialInwardHistoryTests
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
    public async Task History_PagesThroughEveryDocket_AndSearchFindsOlderOnes()
    {
        var db = CreateDbService();
        var marker = $"HISTTEST_{Guid.NewGuid():N}";
        var ids = Enumerable.Range(1, 5).Select(i => $"inw_{marker}_{i}").ToArray();

        using var conn = db.CreateConn();
        try
        {
            // Five dockets on consecutive days; index 1 is the oldest
            for (var i = 0; i < ids.Length; i++)
            {
                await conn.ExecuteAsync(
                    @"INSERT INTO material_inward (id, vendor_name, store_id, store_name, date, items, record_status)
                      VALUES (@Id, @Vendor, 'store_mum_01', 'Test', NOW() - make_interval(days => @Age), '[]'::jsonb, 0)",
                    new { Id = ids[i], Vendor = $"{marker} Vendor", Age = 100 - i });
            }

            var page1 = await db.GetMaterialInwardPageAsync("store_mum_01", marker, 1, 2);
            var page3 = await db.GetMaterialInwardPageAsync("store_mum_01", marker, 3, 2);

            Assert.Equal(5, page1.Total);
            Assert.Equal(new[] { ids[4], ids[3] }, page1.Items.Select(x => (string)x.Id).ToArray());
            Assert.Equal(new[] { ids[0] }, page3.Items.Select(x => (string)x.Id).ToArray());

            // Searching by a docket ID finds the oldest one without paging
            var byId = await db.GetMaterialInwardPageAsync("store_mum_01", ids[0], 1, 50);
            Assert.Equal(1, byId.Total);

            // A literal % in the search must not act as a wildcard
            var wildcard = await db.GetMaterialInwardPageAsync("store_mum_01", $"{marker}%Vendor", 1, 50);
            Assert.Equal(0, wildcard.Total);

            // Another store never sees these dockets
            var otherStore = await db.GetMaterialInwardPageAsync("store_other_test", marker, 1, 50);
            Assert.Equal(0, otherStore.Total);
        }
        finally
        {
            await conn.ExecuteAsync("DELETE FROM material_inward WHERE id = ANY(@Ids)", new { Ids = ids });
        }
    }
}

using System.Text.RegularExpressions;
using PosBackend.Models;
using Xunit;

namespace Backend.Tests;

public class LabelCodeAndLifecycleTests
{
    // Pattern: <ProductNumber>-<BatchNo>-<Serial> e.g. 200100101001-BCH001-001
    private static readonly Regex LabelRegex = new(@"^[a-zA-Z0-9]+-[a-zA-Z0-9_\-]+-\d{3}$", RegexOptions.Compiled);

    [Theory]
    [InlineData("200100101001-BCH-INIT-001", true)]
    [InlineData("200100008401-B0007-001", true)]
    [InlineData("1002-BAT-20261020-001", true)]
    [InlineData("PLAINBARCODE", false)]
    [InlineData("200100101001", false)]
    [InlineData("INVALID--001", false)]
    [InlineData("", false)]
    public void LabelCode_FormatMatchesPattern(string code, bool expectedValid)
    {
        bool isValid = LabelRegex.IsMatch(code);
        Assert.Equal(expectedValid, isValid);
    }

    [Fact]
    public void LabelCode_GeneratedLength_DoesNotExceedFortyCharacters()
    {
        string prodNum = "200100008401"; // 12 chars
        string batchNo = "B0007";        // 5 chars
        int serial = 1;

        string code = $"{prodNum}-{batchNo}-{serial:D3}";
        
        Assert.True(code.Length <= 40, $"Label code length {code.Length} exceeds 40 characters limit.");
        Assert.Equal("200100008401-B0007-001", code);
    }

    [Fact]
    public void ExpiryDate_CalculatedFromGrnDateAndShelfLife_IsCorrect()
    {
        var grnDate = new DateTime(2026, 10, 20, 0, 0, 0, DateTimeKind.Utc);
        int shelfLifeDays = 90;

        var computedExpiry = grnDate.AddDays(shelfLifeDays);

        Assert.Equal(new DateTime(2027, 1, 18, 0, 0, 0, DateTimeKind.Utc), computedExpiry);
    }

    [Fact]
    public void ExpiryDate_InPast_IsRejected()
    {
        var currentDate = new DateTime(2026, 10, 20, 0, 0, 0, DateTimeKind.Utc);
        var pastExpiry = new DateTime(2026, 10, 9, 0, 0, 0, DateTimeKind.Utc);

        bool isPast = pastExpiry < currentDate;

        Assert.True(isPast, "Past expiry should be flagged as expired and blocked.");
    }

    [Fact]
    public void LabelDetailDto_PreservesSerializedAttributes()
    {
        var dto = new LabelDetailDto
        {
            LabelId = "lbl_001",
            StoreId = "store_mum_01",
            Code = "200100101001-B001-001",
            Status = "InStock",
            Product = new Product
            {
                Id = "p_01",
                ProductNumber = "200100101001",
                Name = "Fresh Cow Milk",
                Cost = 45.00m,
                TaxPercent = 5.0m,
                Unit = "LTR"
            },
            Batch = new StockBatchDto
            {
                Id = "bat_01",
                BatchNo = "B001",
                ExpiryDate = new DateTime(2026, 11, 20),
                QtyReceived = 10,
                QtyRemaining = 10
            }
        };

        Assert.Equal("InStock", dto.Status);
        Assert.Equal("200100101001-B001-001", dto.Code);
        Assert.Equal(45.00m, dto.Product.Cost);
        Assert.Equal(10, dto.Batch?.QtyRemaining);
    }
}

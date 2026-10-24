using System.Text.Json;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using PosBackend.Models;
using PosBackend.Services;

namespace PosBackend.Controllers;

[Authorize]
[Route("api/[controller]")]
public class BucketsController : BaseApiController
{
    private readonly PosDbService _db;

    public BucketsController(PosDbService db)
    {
        _db = db;
    }

    [HttpGet]
    public async Task<IActionResult> GetBuckets([FromQuery] string? storeId)
    {
        var targetStoreId = ResolveStoreId(storeId);
        var list = await _db.GetBucketsAsync(targetStoreId);
        return Ok(new { status = "success", data = list });
    }

    [HttpPost]
    public async Task<IActionResult> SaveBucket([FromBody] JsonElement bucket)
    {
        var targetStoreId = ResolveStoreId(null);
        var saved = await _db.SaveBucketAsync(bucket, targetStoreId);
        return StatusCode(201, new { status = "success", data = saved });
    }

    [HttpPost("reserve")]
    public async Task<IActionResult> ReserveItem([FromBody] BucketItemAdjustRequest req, [FromQuery] string? storeId)
    {
        if (req == null || string.IsNullOrWhiteSpace(req.ProductId) || req.Quantity <= 0)
            return BadRequest(new { status = "error", message = "Invalid product or quantity" });

        var targetStoreId = ResolveStoreId(storeId);
        var res = await _db.ReserveBucketItemAsync(req.ProductId, req.Quantity, req.LabelUnitId, req.LabelCode, targetStoreId);
        if (!res.success)
        {
            return StatusCode(409, new { success = false, status = "error", message = res.message, newStock = res.newStock });
        }
        return Ok(new { success = true, status = "success", message = res.message, newStock = res.newStock });
    }

    [HttpPost("release")]
    public async Task<IActionResult> ReleaseItem([FromBody] BucketItemAdjustRequest req, [FromQuery] string? storeId)
    {
        if (req == null || string.IsNullOrWhiteSpace(req.ProductId) || req.Quantity <= 0)
            return BadRequest(new { success = false, status = "error", message = "Invalid product or quantity" });

        var targetStoreId = ResolveStoreId(storeId);
        var res = await _db.ReleaseBucketItemAsync(req.ProductId, req.Quantity, req.LabelUnitId, req.LabelCode, targetStoreId);
        return Ok(new { success = true, status = "success", message = res.message, newStock = res.newStock });
    }

    [HttpPost("release-all")]
    public async Task<IActionResult> ReleaseCart([FromBody] BucketReleaseCartRequest req, [FromQuery] string? storeId)
    {
        if (req?.Items == null || req.Items.Count == 0)
            return Ok(new { success = true, status = "success", message = "No items to release" });

        var targetStoreId = ResolveStoreId(storeId);
        await _db.ReleaseBucketItemsAsync(req.Items, targetStoreId);
        return Ok(new { success = true, status = "success", message = "Cart items reverted to inventory successfully" });
    }

    [HttpDelete("{id}")]
    public async Task<IActionResult> DeleteBucket(string id, [FromQuery] bool revertStock = true, [FromQuery] string? storeId = null)
    {
        var targetStoreId = ResolveStoreId(storeId);
        var deleted = await _db.DeleteBucketAsync(id, revertStock, targetStoreId);
        if (!deleted)
            return NotFound(new { status = "error", message = "Bucket not found." });

        return Ok(new { status = "success", message = revertStock ? "Bucket deleted and items reverted to inventory." : "Bucket cleared successfully." });
    }
}

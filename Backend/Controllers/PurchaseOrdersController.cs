using System.Text.Json;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using PosBackend.Services;

namespace PosBackend.Controllers;

[Authorize(Roles = "Admin,admin,Inventory,inventory,Inventory Manager,Store Manager,Manager")]
[Route("api/purchase-orders")]
[Route("api/purchase_orders")]
public partial class PurchaseOrdersController : BaseApiController
{
    private readonly PosDbService _db;

    public PurchaseOrdersController(PosDbService db)
    {
        _db = db;
    }

    [HttpGet]
    public async Task<IActionResult> GetPurchaseOrders(
        [FromQuery] string? status, 
        [FromQuery] string? vendorId, 
        [FromQuery] string? search,
        [FromQuery] string? excludeStatus,
        [FromQuery] string? storeId,
        [FromQuery] int page = 1,
        [FromQuery] int pageSize = 50)
    {
        var targetStoreId = ResolveStoreId(storeId);
        var list = (await _db.GetPurchaseOrdersAsync(status, vendorId, search, excludeStatus, targetStoreId)).ToList();
        
        var totalCount = list.Count;
        var pagedItems = list.Skip((Math.Max(1, page) - 1) * Math.Max(1, pageSize)).Take(Math.Max(1, pageSize)).ToList();

        return Ok(new {
            status = "success",
            count = totalCount,
            pageNumber = page,
            pageSize = pageSize,
            totalPages = (int)Math.Ceiling((double)totalCount / Math.Max(1, pageSize)),
            data = pagedItems
        });
    }

    [HttpGet("stats")]
    public async Task<IActionResult> GetPurchaseOrderStats([FromQuery] string? storeId)
    {
        var targetStoreId = ResolveStoreId(storeId);
        var stats = await _db.GetPurchaseOrderStatsAsync(targetStoreId);
        return Ok(new { status = "success", data = stats });
    }

    [HttpGet("{id}")]
    public async Task<IActionResult> GetPurchaseOrderById(string id)
    {
        var item = await _db.GetPurchaseOrderByIdAsync(id, ResolveStoreId(null));
        if (item == null)
            return NotFound(new { status = "error", message = "Purchase Order not found" });

        if (!CanAccessStore((string?)item.StoreId))
            return Forbid();

        return Ok(item);
    }

    [HttpPost]
    public async Task<IActionResult> CreatePurchaseOrder([FromBody] JsonElement body)
    {
        var targetStoreId = ResolveStoreId(null);
        var created = await _db.CreatePurchaseOrderAsync(body, targetStoreId);
        return StatusCode(201, created);
    }

    [HttpPut("{id}/status")]
    public async Task<IActionResult> UpdatePurchaseOrderStatus(string id, [FromBody] StatusUpdateRequest body)
    {
        var existing = await _db.GetPurchaseOrderByIdAsync(id, ResolveStoreId(null));
        if (existing == null)
            return NotFound(new { status = "error", message = "Purchase Order not found" });
        if (!CanAccessStore((string?)existing.StoreId))
            return Forbid();

        var status = !string.IsNullOrWhiteSpace(body?.Status) ? body.Status : "Received";
        var current = (string?)existing.Status ?? "Sent";
        if (!IsAllowedPoTransition(current, status))
            return BadRequest(new { status = "error", message = $"A '{current}' purchase order can't be changed to '{status}'." });

        var updated = await _db.UpdatePurchaseOrderStatusAsync((string)existing.Id, status);
        if (updated == null)
            return NotFound(new { status = "error", message = "Purchase Order not found" });

        return Ok(updated);
    }
}

public partial class PurchaseOrdersController
{
    // Received and Cancelled are final; re-sending the current status is a no-op.
    private static readonly HashSet<string> KnownPoStatuses = new(StringComparer.OrdinalIgnoreCase) { "Sent", "Partially Received", "Received", "Cancelled" };

    public static bool IsAllowedPoTransition(string current, string next)
    {
        if (!KnownPoStatuses.Contains(next)) return false;
        if (string.Equals(current, next, StringComparison.OrdinalIgnoreCase)) return true;
        return current.ToLowerInvariant() switch
        {
            "sent" => !next.Equals("Sent", StringComparison.OrdinalIgnoreCase),
            "partially received" => next.Equals("Received", StringComparison.OrdinalIgnoreCase) || next.Equals("Cancelled", StringComparison.OrdinalIgnoreCase),
            _ => false
        };
    }
}

public class StatusUpdateRequest
{
    public string? Status { get; set; }
}

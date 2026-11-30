using System.Text.Json;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using PosBackend.Services;

namespace PosBackend.Controllers;

[Authorize(Roles = "Admin,admin,Inventory,inventory,Inventory Manager,Store Manager,Manager")]
[Route("api/material-inward")]
[Route("api/material_inward")]
public class MaterialInwardController : BaseApiController
{
    private readonly PosDbService _db;

    public MaterialInwardController(PosDbService db)
    {
        _db = db;
    }

    [HttpGet]
    public async Task<IActionResult> GetMaterialInward(
        [FromQuery] string? storeId,
        [FromQuery] string? search,
        [FromQuery] int page = 1,
        [FromQuery] int pageSize = 50)
    {
        var targetStoreId = ResolveStoreId(storeId);
        var size = Math.Clamp(pageSize, 1, 200);
        var (items, totalCount) = await _db.GetMaterialInwardPageAsync(targetStoreId, search, page, size);

        return Ok(new {
            status = "success",
            count = totalCount,
            pageNumber = Math.Max(1, page),
            pageSize = size,
            totalPages = (int)Math.Ceiling((double)totalCount / size),
            data = items
        });
    }

    // History table: the total travels inside data, since the UI's API client unwraps data and drops top-level fields
    [HttpGet("history")]
    public async Task<IActionResult> GetMaterialInwardHistory(
        [FromQuery] string? storeId,
        [FromQuery] string? search,
        [FromQuery] int page = 1,
        [FromQuery] int pageSize = 25)
    {
        var targetStoreId = ResolveStoreId(storeId);
        var size = Math.Clamp(pageSize, 1, 200);
        var (items, total) = await _db.GetMaterialInwardPageAsync(targetStoreId, search, page, size);
        return Ok(new { status = "success", data = new { items, total, page = Math.Max(1, page), pageSize = size } });
    }

    [HttpGet("stats")]
    public async Task<IActionResult> GetMaterialInwardStats([FromQuery] string? storeId)
    {
        var targetStoreId = ResolveStoreId(storeId);
        var stats = await _db.GetMaterialInwardStatsAsync(targetStoreId);
        return Ok(new { status = "success", data = stats });
    }

    [HttpGet("{id}")]
    public async Task<IActionResult> GetMaterialInwardById(string id)
    {
        var item = await _db.GetMaterialInwardByIdAsync(id);
        if (item == null)
            return NotFound(new { status = "error", message = "Material Inward not found" });

        if (!CanAccessStore((string?)item.StoreId))
            return Forbid();

        return Ok(item);
    }

    [HttpPost]
    public async Task<IActionResult> CreateMaterialInward([FromBody] JsonElement body)
    {
        try
        {
            var targetStoreId = ResolveStoreId(null);
            var userId = GetCurrentUserId();
            var created = await _db.CreateMaterialInwardAsync(body, targetStoreId, userId);
            return StatusCode(201, created);
        }
        catch (InvalidOperationException ex)
        {
            return BadRequest(new { status = "error", message = ex.Message });
        }
    }
}

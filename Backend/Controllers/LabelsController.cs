using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using PosBackend.Services;

namespace PosBackend.Controllers;

[Authorize]
[ApiController]
[Route("api/[controller]")]
public class LabelsController : BaseApiController
{
    private readonly PosDbService _db;
    private readonly ILogger<LabelsController> _logger;

    public LabelsController(PosDbService db, ILogger<LabelsController> logger)
    {
        _db = db;
        _logger = logger;
    }

    /// <summary>
    /// Look up a serialized label unit (or plain barcode fallback) by its unique code.
    /// Returns 200 for InStock labels; returns 400 with specific flags for Sold/Void/Returned labels.
    /// </summary>
    [HttpGet("{code}")]
    public async Task<IActionResult> GetLabelByCode(string code, [FromQuery] string? storeId = null)
    {
        if (string.IsNullOrWhiteSpace(code))
        {
            return BadRequest(new { status = "error", message = "Label code cannot be empty." });
        }

        var targetStoreId = ResolveStoreId(storeId);
        var label = await _db.GetLabelByCodeAsync(code, targetStoreId);

        if (label == null)
        {
            return NotFound(new { 
                status = "error", 
                message = $"Label code '{code}' was not found in catalog or active inventory." 
            });
        }

        if (label.Status.Equals("Sold", StringComparison.OrdinalIgnoreCase))
        {
            return BadRequest(new {
                status = "error",
                isSold = true,
                message = $"Label '{label.Code}' has already been sold on invoice {label.SoldInvoiceId ?? "N/A"}.",
                data = label
            });
        }

        if (label.Status.Equals("Void", StringComparison.OrdinalIgnoreCase))
        {
            return BadRequest(new {
                status = "error",
                isVoid = true,
                message = $"Label '{label.Code}' has been marked as Void.",
                data = label
            });
        }

        if (label.Status.Equals("Returned", StringComparison.OrdinalIgnoreCase))
        {
            return BadRequest(new {
                status = "error",
                isReturned = true,
                message = $"Label '{label.Code}' has been returned to vendor.",
                data = label
            });
        }

        return Ok(new {
            status = "success",
            data = label
        });
    }

    /// <summary>
    /// Query paginated list of serialized label units for a GRN docket, batch, or product.
    /// </summary>
    [HttpGet]
    public async Task<IActionResult> GetLabels(
        [FromQuery] string? storeId = null,
        [FromQuery] string? grnId = null,
        [FromQuery] string? batchId = null,
        [FromQuery] string? productId = null,
        [FromQuery] string? status = null,
        [FromQuery] string? search = null,
        [FromQuery] int page = 1,
        [FromQuery] int pageSize = 100)
    {
        var targetStoreId = ResolveStoreId(storeId);
        page = Math.Clamp(page, 1, 100_000);
        pageSize = Math.Clamp(pageSize, 1, 1000);
        var (items, total) = await _db.GetLabelsAsync(
            targetStoreId, grnId, batchId, productId, status, search, page, pageSize);

        var totalPages = (int)Math.Ceiling((double)total / Math.Max(1, pageSize));

        return Ok(new {
            status = "success",
            count = total,
            pageNumber = page,
            pageSize = pageSize,
            totalPages,
            data = items
        });
    }
}

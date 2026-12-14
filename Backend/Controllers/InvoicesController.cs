using System.Collections.Concurrent;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using PosBackend.Models;
using PosBackend.Services;

namespace PosBackend.Controllers;

public class CancelInvoiceRequest
{
    public string? Reason { get; set; }
}

[Authorize]
[Route("api/[controller]")]
public class InvoicesController : BaseApiController
{
    private readonly PosDbService _db;
    private readonly ILogger<InvoicesController> _logger;

    // Idempotency cache to prevent duplicate checkout requests on retry
    private static readonly ConcurrentDictionary<string, (Invoice Invoice, DateTime Timestamp)> _idempotencyCache = new();
    private static readonly ConcurrentDictionary<string, byte> _inFlightKeys = new();

    public InvoicesController(PosDbService db, ILogger<InvoicesController> logger)
    {
        _db = db;
        _logger = logger;
    }

    [HttpGet]
    public async Task<IActionResult> GetInvoices(
        [FromQuery] string? startDate, 
        [FromQuery] string? endDate, 
        [FromQuery] string? search, 
        [FromQuery] int? paymentMode, 
        [FromQuery] string? status,
        [FromQuery] string? storeId,
        [FromQuery] int page = 1,
        [FromQuery] int pageSize = 50)
    {
        var targetStoreId = ResolveStoreId(storeId);
        var list = (await _db.GetInvoicesAsync(startDate, endDate, search, paymentMode, status, targetStoreId)).ToList();
        
        // Pagination
        var totalCount = list.Count;
        pageSize = Math.Clamp(pageSize, 1, 5000);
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
    public async Task<IActionResult> GetInvoiceStats([FromQuery] string? storeId)
    {
        var targetStoreId = ResolveStoreId(storeId);
        var stats = await _db.GetInvoiceStatsAsync(targetStoreId);
        return Ok(new { status = "success", data = stats });
    }

    [HttpGet("{id}")]
    public async Task<IActionResult> GetInvoiceById(string id)
    {
        var found = await _db.GetInvoiceByIdAsync(id);
        if (found == null)
            return NotFound(new { status = "error", message = "Invoice not found" });

        if (!CanAccessStore(found.StoreId))
            return Forbid();

        return Ok(new { status = "success", data = found });
    }

    [HttpPost]
    public async Task<IActionResult> CreateInvoice([FromBody] CreateInvoiceRequest req)
    {
        if (req?.Cart == null || req.Cart.Items == null || req.Cart.Items.Count == 0)
            return BadRequest(new { status = "error", message = "Cannot generate invoice for an empty cart." });

        var targetStoreId = ResolveStoreId(req.ActiveStore?.Id);
        // Store name, state (CGST/SGST vs IGST) and invoice prefix always come from the database
        req.ActiveStore = await _db.GetStoreProfileAsync(targetStoreId);

        // Idempotency key, scoped to this store and user; a key already being processed is refused
        var rawKey = req.IdempotencyKey ?? Request.Headers["X-Idempotency-Key"].FirstOrDefault();
        var idempotencyKey = string.IsNullOrWhiteSpace(rawKey) ? null : $"{targetStoreId}:{GetCurrentUserId()}:{rawKey}";
        if (idempotencyKey != null)
        {
            if (_idempotencyCache.TryGetValue(idempotencyKey, out var cached) && cached.Timestamp > DateTime.UtcNow.AddMinutes(-15))
            {
                _logger.LogInformation("Returning idempotent response for invoice {Invoice}", cached.Invoice.DocumentNumber);
                return Ok(new { status = "success", message = "Duplicate request detected; returned cached transaction.", data = cached.Invoice });
            }
            if (!_inFlightKeys.TryAdd(idempotencyKey, 0))
                return Conflict(new { status = "error", message = "This bill is already being processed." });
            // A request that finished between the cache check and TryAdd has cached its invoice by now
            if (_idempotencyCache.TryGetValue(idempotencyKey, out var justDone) && justDone.Timestamp > DateTime.UtcNow.AddMinutes(-15))
            {
                _inFlightKeys.TryRemove(idempotencyKey, out _);
                return Ok(new { status = "success", message = "Duplicate request detected; returned cached transaction.", data = justDone.Invoice });
            }
        }

        try
        {
            var userId = GetCurrentUserId();
            var created = await _db.CreateInvoiceAsync(req.Cart, req.ActiveStore, userId);

            if (!string.IsNullOrWhiteSpace(idempotencyKey))
            {
                var now = DateTime.UtcNow;
                foreach (var kv in _idempotencyCache)
                {
                    if (kv.Value.Timestamp <= now.AddMinutes(-15))
                        _idempotencyCache.TryRemove(kv.Key, out _);
                }
                if (_idempotencyCache.Count >= 500)
                {
                    var oldestKey = _idempotencyCache.OrderBy(kv => kv.Value.Timestamp).Select(kv => kv.Key).FirstOrDefault();
                    if (oldestKey != null) _idempotencyCache.TryRemove(oldestKey, out _);
                }
                _idempotencyCache[idempotencyKey] = (created, now);
            }

            return StatusCode(201, new { status = "success", data = created });
        }
        catch (InsufficientStockException ex)
        {
            _logger.LogWarning("Checkout conflict: {Message}", ex.Message);
            return StatusCode(409, new {
                status = "error",
                title = "Insufficient Stock",
                message = ex.Message,
                product = ex.ProductName,
                available = ex.AvailableQuantity,
                requested = ex.RequestedQuantity
            });
        }
        catch (InvalidOperationException ex)
        {
            return BadRequest(new { status = "error", message = ex.Message });
        }
        finally
        {
            if (idempotencyKey != null) _inFlightKeys.TryRemove(idempotencyKey, out _);
        }
    }

    [HttpPost("{id}/cancel")]
    public async Task<IActionResult> CancelInvoice(string id, [FromBody] CancelInvoiceRequest? req)
    {
        var role = GetCurrentUserRole().ToLowerInvariant();
        if (role is not ("admin" or "store manager" or "manager"))
        {
            return StatusCode(403, new { status = "error", message = "Only a Store Manager or Admin can cancel invoices." });
        }

        var existing = await _db.GetInvoiceByIdAsync(id);
        if (existing == null)
            return NotFound(new { status = "error", message = "Invoice not found" });

        if (!CanAccessStore(existing.StoreId))
            return Forbid();

        if (existing.RecordStatus == 1)
            return BadRequest(new { status = "error", message = "This invoice is already cancelled." });

        var userId = GetCurrentUserId();
        var cancelled = await _db.CancelInvoiceAsync(id, req?.Reason, userId);
        if (cancelled == null)
            return NotFound(new { status = "error", message = "Invoice not found" });

        return Ok(new { status = "success", message = "Invoice cancelled successfully and stock restored.", data = cancelled });
    }
}

using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using PosBackend.Models;
using PosBackend.Services;

namespace PosBackend.Controllers;

[Authorize]
[Route("api/[controller]")]
public class CustomersController : BaseApiController
{
    private readonly PosDbService _db;

    public CustomersController(PosDbService db)
    {
        _db = db;
    }

    [HttpGet]
    public async Task<IActionResult> GetCustomers(
        [FromQuery] string? search,
        [FromQuery] int page = 1,
        [FromQuery] int pageSize = 50)
    {
        var list = (await _db.GetCustomersAsync(search)).ToList();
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
    public async Task<IActionResult> GetCustomerStats()
    {
        var stats = await _db.GetCustomerStatsAsync();
        return Ok(new { status = "success", data = stats });
    }

    [HttpGet("by-mobile/{mobile}")]
    public async Task<IActionResult> GetCustomerByMobile(string mobile)
    {
        var found = await _db.GetCustomerByMobileAsync(mobile);
        if (found == null)
            return NotFound(new { status = "error", message = "Customer not found" });

        return Ok(new { status = "success", data = found });
    }

    [HttpGet("{id}")]
    public async Task<IActionResult> GetCustomerById(string id)
    {
        var found = await _db.GetCustomerByIdAsync(id);
        if (found == null)
            return NotFound(new { status = "error", message = "Customer not found" });

        return Ok(new { status = "success", data = found });
    }

    [HttpGet("{id}/invoices")]
    public async Task<IActionResult> GetCustomerInvoices(string id)
    {
        var cust = await _db.GetCustomerByIdAsync(id);
        var invoices = await _db.GetCustomerInvoicesAsync(id, cust?.MobileNumber);
        return Ok(new { status = "success", data = invoices });
    }

    [HttpPost]
    public async Task<IActionResult> CreateCustomer([FromBody] Customer customer)
    {
        if (string.IsNullOrWhiteSpace(customer.Name) || string.IsNullOrWhiteSpace(customer.MobileNumber))
            return BadRequest(new { status = "error", message = "Name and MobileNumber are required." });

        if (string.IsNullOrWhiteSpace(customer.StoreId))
            customer.StoreId = ResolveStoreId(null);

        var created = await _db.CreateCustomerAsync(customer);
        return StatusCode(201, new { status = "success", data = created });
    }

    [HttpPut("{id}")]
    public async Task<IActionResult> UpdateCustomer(string id, [FromBody] Customer customer)
    {
        var updated = await _db.UpdateCustomerAsync(id, customer);
        return Ok(new { status = "success", data = updated });
    }

    [Authorize(Roles = "Admin,admin,Store Manager,Manager")]
    [HttpDelete("{id}")]
    public async Task<IActionResult> DeleteCustomer(string id)
    {
        await _db.DeleteCustomerAsync(id);
        return Ok(new { status = "success", message = "Customer soft deleted" });
    }
}

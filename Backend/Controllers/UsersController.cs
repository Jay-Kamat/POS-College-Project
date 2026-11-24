using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using PosBackend.Models;
using PosBackend.Services;

namespace PosBackend.Controllers;

public class UpdatePermissionRequest
{
    public string? Module { get; set; }
    public string? Role { get; set; }
    public string? Action { get; set; }
    public bool? Value { get; set; }

    // Compatibility with legacy frontend payload keys
    public int? ModuleIndex { get; set; }
    public string? RoleKey { get; set; }
    public string? ActionKey { get; set; }
}

public class UpdateRoleRequest
{
    public string Role { get; set; } = "Cashier";
}

[Authorize(Roles = "Admin,admin,Store Manager,Manager")]
[Route("api/[controller]")]
public class UsersController : BaseApiController
{
    private readonly PosDbService _db;

    public UsersController(PosDbService db)
    {
        _db = db;
    }

    [HttpGet]
    public async Task<IActionResult> GetUsers([FromQuery] int page = 1, [FromQuery] int pageSize = 50)
    {
        var users = (await _db.GetUsersAsync()).ToList();
        var totalCount = users.Count;
        var pagedItems = users.Skip((Math.Max(1, page) - 1) * Math.Max(1, pageSize)).Take(Math.Max(1, pageSize)).ToList();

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
    public async Task<IActionResult> GetUserStats()
    {
        var stats = await _db.GetUserStatsAsync();
        return Ok(stats);
    }

    [Authorize(Roles = "Admin,admin")]
    [HttpPost]
    public async Task<IActionResult> CreateUser([FromBody] CreateUserRequest user)
    {
        if (string.IsNullOrWhiteSpace(user.Name) || string.IsNullOrWhiteSpace(user.Email))
            return BadRequest(new { status = "error", message = "Name and Email are required." });

        var created = await _db.CreateUserAsync(user, user.Password);
        return StatusCode(201, created);
    }

    [Authorize(Roles = "Admin,admin")]
    [HttpPut("{id}")]
    public async Task<IActionResult> UpdateUser(string id, [FromBody] CreateUserRequest user)
    {
        var updated = await _db.UpdateUserAsync(id, user, user.Password);
        if (updated == null)
            return NotFound(new { status = "error", message = "User not found." });

        return Ok(updated);
    }

    [Authorize(Roles = "Admin,admin")]
    [HttpPut("{id}/role")]
    public async Task<IActionResult> UpdateUserRole(string id, [FromBody] UpdateRoleRequest req)
    {
        var updated = await _db.UpdateUserRoleAsync(id, req.Role);
        if (updated == null)
            return NotFound(new { status = "error", message = "User not found." });

        return Ok(updated);
    }

    [Authorize(Roles = "Admin,admin")]
    [HttpDelete("{id}")]
    public async Task<IActionResult> DeleteUser(string id)
    {
        await _db.DeleteUserAsync(id);
        return Ok(new { status = "success", message = "User deleted successfully." });
    }

    [HttpGet("permissions-matrix")]
    public async Task<IActionResult> GetPermissionsMatrix()
    {
        var matrix = await _db.GetPermissionsMatrixAsync();
        return Ok(matrix);
    }

    [Authorize(Roles = "Admin,admin")]
    [HttpPut("permissions-matrix")]
    public async Task<IActionResult> UpdatePermission([FromBody] UpdatePermissionRequest req)
    {
        var matrixRows = (await _db.GetPermissionsMatrixAsync()).ToList();
        var moduleName = !string.IsNullOrWhiteSpace(req.Module)
            ? req.Module.Trim()
            : (req.ModuleIndex.HasValue && req.ModuleIndex.Value >= 0 && req.ModuleIndex.Value < matrixRows.Count
                ? (string)matrixRows[req.ModuleIndex.Value].module
                : string.Empty);

        var roleName = !string.IsNullOrWhiteSpace(req.Role) ? req.Role! : (req.RoleKey ?? "cashier");
        var actionName = !string.IsNullOrWhiteSpace(req.Action) ? req.Action! : (req.ActionKey ?? "view");
        var value = req.Value ?? true;

        if (string.IsNullOrWhiteSpace(moduleName))
            return BadRequest(new { status = "error", message = "Module is required." });

        await _db.UpdatePermissionAsync(moduleName, roleName, actionName, value);
        var matrix = await _db.GetPermissionsMatrixAsync();
        return Ok(matrix);
    }

    [Authorize(Roles = "Admin,admin")]
    [HttpPost("permissions-matrix/bulk")]
    public async Task<IActionResult> SavePermissionsMatrixBulk([FromBody] List<PermissionMatrixRowDto> rows)
    {
        await _db.SavePermissionsMatrixBulkAsync(rows);
        var matrix = await _db.GetPermissionsMatrixAsync();
        return Ok(matrix);
    }
}

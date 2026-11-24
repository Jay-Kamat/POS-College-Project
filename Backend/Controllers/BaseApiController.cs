using System.Security.Claims;
using Microsoft.AspNetCore.Mvc;

namespace PosBackend.Controllers;

[ApiController]
public abstract class BaseApiController : ControllerBase
{
    protected bool IsAdminRole()
    {
        var role = User.FindFirstValue(ClaimTypes.Role)?.Trim();
        return string.Equals(role, "Admin", StringComparison.OrdinalIgnoreCase);
    }

    protected string ResolveStoreId(string? requestedStoreId = null)
    {
        var userStoreId = User.FindFirst("store_id")?.Value?.Trim();

        // Only Admin users may switch or explicitly target another outlet
        if (IsAdminRole())
        {
            if (!string.IsNullOrWhiteSpace(requestedStoreId))
                return requestedStoreId.Trim();

            var header = Request.Headers["X-Store-Id"].FirstOrDefault();
            if (!string.IsNullOrWhiteSpace(header))
                return header.Trim();

            return !string.IsNullOrWhiteSpace(userStoreId) ? userStoreId : "store_mum_01";
        }

        // Non-Admin roles remain strictly locked to their JWT store_id claim
        return !string.IsNullOrWhiteSpace(userStoreId) ? userStoreId : "store_mum_01";
    }

    protected bool CanAccessStore(string? entityStoreId)
    {
        if (IsAdminRole() || string.IsNullOrWhiteSpace(entityStoreId))
            return true;

        return string.Equals(entityStoreId.Trim(), ResolveStoreId(), StringComparison.OrdinalIgnoreCase);
    }

    protected string GetCurrentUserId()
    {
        var id = User.FindFirstValue(ClaimTypes.NameIdentifier);
        if (string.IsNullOrWhiteSpace(id))
        {
            throw new UnauthorizedAccessException("Authenticated user identity is missing from the token.");
        }
        return id;
    }

    protected string GetCurrentUserRole()
    {
        var role = User.FindFirstValue(ClaimTypes.Role);
        if (string.IsNullOrWhiteSpace(role))
        {
            throw new UnauthorizedAccessException("Authenticated user role is missing from the token.");
        }
        return role;
    }
}

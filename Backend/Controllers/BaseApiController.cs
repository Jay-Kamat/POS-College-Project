using System.Security.Claims;
using Microsoft.AspNetCore.Mvc;

namespace PosBackend.Controllers;

[ApiController]
public abstract class BaseApiController : ControllerBase
{
    protected string ResolveStoreId(string? requestedStoreId = null)
    {
        // 1. If explicit query parameter is provided and non-empty, use it
        if (!string.IsNullOrWhiteSpace(requestedStoreId))
        {
            return requestedStoreId.Trim();
        }

        // 2. If client sent X-Store-Id header, use it
        var header = Request.Headers["X-Store-Id"].FirstOrDefault();
        if (!string.IsNullOrWhiteSpace(header))
        {
            return header.Trim();
        }

        // 3. If authenticated user has an assigned store claim, use it
        var userStoreId = User.FindFirst("store_id")?.Value;
        if (!string.IsNullOrWhiteSpace(userStoreId))
        {
            return userStoreId.Trim();
        }

        // 4. Safe fallback to primary default store
        return "store_mum_01";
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

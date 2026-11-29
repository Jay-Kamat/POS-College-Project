using System.Reflection;
using Microsoft.AspNetCore.Authorization;
using PosBackend.Controllers;
using Xunit;

namespace Backend.Tests;

public class RoleAuthorizationTests
{
    private static string[] RolesOn(Type controller, string action)
    {
        var method = controller.GetMethod(action, BindingFlags.Public | BindingFlags.Instance)
            ?? throw new InvalidOperationException($"{controller.Name}.{action} not found");
        return method.GetCustomAttributes<AuthorizeAttribute>()
            .Where(a => !string.IsNullOrWhiteSpace(a.Roles))
            .SelectMany(a => a.Roles!.Split(',', StringSplitOptions.TrimEntries))
            .ToArray();
    }

    [Theory]
    [InlineData(nameof(WhatsAppController.GetQrCode))]
    [InlineData(nameof(WhatsAppController.RequestCode))]
    [InlineData(nameof(WhatsAppController.RefreshQr))]
    [InlineData(nameof(WhatsAppController.ResetSession))]
    [InlineData(nameof(WhatsAppController.GetOutbox))]
    [InlineData(nameof(WhatsAppController.RetryOutboxMessage))]
    public void WhatsAppSessionManagement_IsLimitedToManagers(string action)
    {
        var roles = RolesOn(typeof(WhatsAppController), action);
        Assert.Contains("Admin", roles);
        Assert.Contains("Store Manager", roles);
        Assert.DoesNotContain("Cashier", roles);
    }

    [Theory]
    [InlineData(nameof(WhatsAppController.GetStatus))]
    [InlineData(nameof(WhatsAppController.SendReceipt))]
    public void WhatsAppStatusAndReceipts_StayOpenToCashiers(string action)
    {
        Assert.Empty(RolesOn(typeof(WhatsAppController), action));
    }

    [Fact]
    public void CustomerDelete_IsLimitedToManagers()
    {
        var roles = RolesOn(typeof(CustomersController), nameof(CustomersController.DeleteCustomer));
        Assert.Contains("Admin", roles);
        Assert.DoesNotContain("Cashier", roles);
    }
}

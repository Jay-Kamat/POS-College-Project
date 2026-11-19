using Microsoft.Extensions.Configuration;
using PosBackend.Services;

namespace Backend.Tests;

public class StartupSecretsTests
{
    private const string StrongKey = "x9Vq2Lr7Tz4Mw8Kp1Hs6Dn3Fb5Gc0Jy-RandomSecret";

    private static IConfiguration Config(params (string Key, string? Value)[] values) =>
        new ConfigurationBuilder()
            .AddInMemoryCollection(values.Select(v => new KeyValuePair<string, string?>(v.Key, v.Value)))
            .Build();

    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public void MissingJwtKey_FailsInEveryEnvironment(bool isDevelopment)
    {
        var ex = Assert.Throws<InvalidOperationException>(() => StartupSecrets.RequireJwtKey(Config(), isDevelopment));
        Assert.Contains("Jwt__Key", ex.Message);
    }

    [Fact]
    public void ShortJwtKey_Fails()
    {
        Assert.Throws<InvalidOperationException>(() =>
            StartupSecrets.RequireJwtKey(Config(("Jwt:Key", "too-short")), isDevelopment: true));
    }

    [Theory]
    [InlineData("DailyMart_Super_Secure_JWT_Secret_Key_Production_2026_!@#$%")]
    [InlineData("CHANGE_THIS_IN_PRODUCTION_ENV_VARIABLE_MIN_32_CHARS_SECRET!")]
    public void PublicOrPlaceholderJwtKey_FailsOutsideDevelopment(string key)
    {
        Assert.Throws<InvalidOperationException>(() =>
            StartupSecrets.RequireJwtKey(Config(("Jwt:Key", key)), isDevelopment: false));
    }

    [Fact]
    public void StrongJwtKey_IsReturned()
    {
        Assert.Equal(StrongKey, StartupSecrets.RequireJwtKey(Config(("Jwt:Key", StrongKey)), isDevelopment: false));
    }

    [Fact]
    public void OpenWaKey_NotRequiredWhenGatewayDisabled()
    {
        Assert.Null(StartupSecrets.RequireOpenWaApiKey(Config(("OpenWA:Enabled", "false")), isDevelopment: false));
    }

    [Fact]
    public void OpenWaKey_RequiredWhenGatewayEnabled()
    {
        Assert.Throws<InvalidOperationException>(() => StartupSecrets.RequireOpenWaApiKey(Config(), isDevelopment: false));
    }

    [Fact]
    public void OpenWaKey_PublicDefaultRejectedOutsideDevelopment()
    {
        Assert.Throws<InvalidOperationException>(() =>
            StartupSecrets.RequireOpenWaApiKey(Config(("OpenWA:ApiKey", "dailymart_openwa_secret_token_2026")), isDevelopment: false));
    }

    [Fact]
    public void OpenWaKey_ApiSecretTakesPrecedence()
    {
        var config = Config(("OpenWA:ApiSecret", StrongKey), ("OpenWA:ApiKey", "other"));
        Assert.Equal(StrongKey, StartupSecrets.RequireOpenWaApiKey(config, isDevelopment: false));
    }
}

namespace PosBackend.Services;

/// <summary>
/// Validates secrets at boot. There are no hard-coded fallbacks: a missing secret always
/// stops startup, and outside Development a weak or placeholder secret stops it too.
/// </summary>
public static class StartupSecrets
{
    public const int MinimumJwtKeyLength = 32;

    // Values that have been published in this repository's docs/configs and must never guard a real deployment.
    private static readonly string[] KnownPublicValues =
    {
        "DailyMart_Super_Secure_JWT_Secret_Key_Production_2026_!@#$%",
        "DailyMart_Super_Secure_JWT_Secret_Key_Production_2026_Minimum_32_Chars!",
        "DailyMart_Super_Secure_Production_Jwt_Secret_Key_2026_Minimum_32_Chars!",
        "DailyMart_Dev_Only_Jwt_Signing_Key_Not_For_Production_2026",
        "dailymart_openwa_secret_token_2026",
        "daily_mart_openwa_secret_2026"
    };

    public static string RequireJwtKey(IConfiguration config, bool isDevelopment)
    {
        var key = Require(config, "Jwt:Key", isDevelopment);
        if (key.Length < MinimumJwtKeyLength)
        {
            throw new InvalidOperationException(
                $"Configuration 'Jwt:Key' must be at least {MinimumJwtKeyLength} characters (set env var Jwt__Key).");
        }
        return key;
    }

    /// <summary>Returns the OpenWA API key, or null when the WhatsApp gateway is disabled.</summary>
    public static string? RequireOpenWaApiKey(IConfiguration config, bool isDevelopment)
    {
        if (!config.GetValue("OpenWA:Enabled", true)) return null;
        var name = string.IsNullOrWhiteSpace(config["OpenWA:ApiSecret"]) ? "OpenWA:ApiKey" : "OpenWA:ApiSecret";
        return Require(config, name, isDevelopment);
    }

    private static string Require(IConfiguration config, string name, bool isDevelopment)
    {
        var value = config[name];
        if (string.IsNullOrWhiteSpace(value))
        {
            throw new InvalidOperationException(
                $"Required secret '{name}' is not configured (set env var {name.Replace(":", "__")}).");
        }

        if (!isDevelopment && IsInsecure(value))
        {
            throw new InvalidOperationException(
                $"Secret '{name}' uses a placeholder or publicly known value. Generate a new random secret for this environment.");
        }

        return value;
    }

    public static bool IsInsecure(string value) =>
        value.Contains("CHANGE_THIS", StringComparison.OrdinalIgnoreCase)
        || KnownPublicValues.Contains(value, StringComparer.Ordinal);
}

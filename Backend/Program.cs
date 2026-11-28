using System.Text;
using System.Threading.RateLimiting;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.AspNetCore.HttpOverrides;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.IdentityModel.Tokens;
using PosBackend.Data;
using PosBackend.Database;
using PosBackend.Middleware;
using PosBackend.Services;

var builder = WebApplication.CreateBuilder(args);

// Configure Port 5000 (or from environment PORT)
var port = Environment.GetEnvironmentVariable("PORT") ?? "5000";
// Explicit IPv4 any-address: Render's port scan looks for a listener on 0.0.0.0
builder.WebHost.UseUrls($"http://0.0.0.0:{port}");

// Add services to the container
builder.Services.AddControllers()
    .AddJsonOptions(options =>
    {
        // Preserve exact property casing (e.g. PascalCase for Models, lowercase for anonymous types)
        options.JsonSerializerOptions.PropertyNamingPolicy = null;
    });

builder.Services.AddEndpointsApiExplorer();
builder.Services.AddOpenApi();
builder.Services.AddHttpClient();

// Rate limiting: strict per-client policy on login, plus a global per-user/per-IP limit for every other endpoint
var globalPermitPerMinute = builder.Configuration.GetValue("RateLimiting:PermitPerMinute", 300);
var loginPermitPerMinute = builder.Configuration.GetValue(
    "RateLimiting:LoginPermitPerMinute",
    builder.Environment.IsDevelopment() ? 60 : 15);
builder.Services.AddRateLimiter(options =>
{
    options.RejectionStatusCode = StatusCodes.Status429TooManyRequests;

    options.AddPolicy("LoginPolicy", httpContext =>
        RateLimitPartition.GetFixedWindowLimiter(
            ClientPartitionKey(httpContext),
            _ => new FixedWindowRateLimiterOptions
            {
                PermitLimit = loginPermitPerMinute,
                Window = TimeSpan.FromMinutes(1),
                QueueLimit = 0
            }));

    options.GlobalLimiter = PartitionedRateLimiter.Create<HttpContext, string>(httpContext =>
        RateLimitPartition.GetFixedWindowLimiter(
            ClientPartitionKey(httpContext),
            _ => new FixedWindowRateLimiterOptions
            {
                PermitLimit = globalPermitPerMinute,
                Window = TimeSpan.FromMinutes(1),
                QueueLimit = 0
            }));
});

// JWT Configuration & Authentication
// Secrets have no fallbacks: startup fails if they are missing (or weak/placeholder outside Development)
var isDevelopment = builder.Environment.IsDevelopment();
var jwtKey = StartupSecrets.RequireJwtKey(builder.Configuration, isDevelopment);
StartupSecrets.RequireOpenWaApiKey(builder.Configuration, isDevelopment);
var jwtIssuer = builder.Configuration["Jwt:Issuer"] ?? "DailyMartPosApi";
var jwtAudience = builder.Configuration["Jwt:Audience"] ?? "DailyMartPosApp";

builder.Services.AddAuthentication(options =>
{
    options.DefaultAuthenticateScheme = JwtBearerDefaults.AuthenticationScheme;
    options.DefaultChallengeScheme = JwtBearerDefaults.AuthenticationScheme;
})
.AddJwtBearer(options =>
{
    options.RequireHttpsMetadata = false; // Dev & local container support
    options.SaveToken = true;
    options.TokenValidationParameters = new TokenValidationParameters
    {
        ValidateIssuerSigningKey = true,
        IssuerSigningKey = new SymmetricSecurityKey(Encoding.UTF8.GetBytes(jwtKey)),
        ValidateIssuer = true,
        ValidIssuer = jwtIssuer,
        ValidateAudience = true,
        ValidAudience = jwtAudience,
        ClockSkew = TimeSpan.Zero
    };
});

builder.Services.AddAuthorization();

// Locked CORS Policy
var allowedOrigins = builder.Configuration.GetSection("Cors:AllowedOrigins").Get<string[]>() 
    ?? new[] { "http://localhost:5173", "http://localhost:3000", "http://127.0.0.1:5173" };

builder.Services.AddCors(options =>
{
    options.AddPolicy("ConfiguredCors", policy =>
    {
        policy.WithOrigins(allowedOrigins)
              .AllowAnyMethod()
              .AllowAnyHeader()
              .AllowCredentials();
    });
});

// Core Dependencies
builder.Services.AddSingleton<IDbConnectionFactory, NpgsqlConnectionFactory>();
builder.Services.AddSingleton<JwtService>();
builder.Services.AddScoped<PosDbService>();
builder.Services.AddTransient<DatabaseMigrator>();

var app = builder.Build();

// Trust reverse proxy forwarded headers (Render, Docker)
var forwardedOptions = new ForwardedHeadersOptions
{
    ForwardedHeaders = ForwardedHeaders.XForwardedFor | ForwardedHeaders.XForwardedProto
};
if (app.Configuration.GetValue("ReverseProxy:TrustForwardedHeaders", false))
{
    // Hosted behind a managed proxy (Render) whose address is not fixed: trust its X-Forwarded-* headers
    forwardedOptions.KnownIPNetworks.Clear();
    forwardedOptions.KnownProxies.Clear();
}
app.UseForwardedHeaders(forwardedOptions);

// Run automated database migrations on startup (configurable via Migrations:AutoMigrate)
using (var scope = app.Services.CreateScope())
{
    var migrator = scope.ServiceProvider.GetRequiredService<DatabaseMigrator>();
    await migrator.MigrateAsync();
}

// Request Tracing and Global Exception Handling
app.UseMiddleware<CorrelationIdMiddleware>();
app.UseMiddleware<GlobalExceptionMiddleware>();

// Security Headers
app.Use(async (context, next) =>
{
    context.Response.Headers.Append("X-Content-Type-Options", "nosniff");
    context.Response.Headers.Append("X-Frame-Options", "DENY");
    context.Response.Headers.Append("X-XSS-Protection", "1; mode=block");
    context.Response.Headers.Append("Referrer-Policy", "strict-origin-when-cross-origin");
    await next();
});

if (app.Environment.IsDevelopment())
{
    app.MapOpenApi();
}
else
{
    app.UseHsts();
}

app.UseCors("ConfiguredCors");

app.UseAuthentication();
app.UseRateLimiter(); // after authentication so limits partition by signed-in user
app.UseAuthorization();

app.MapControllers();

Console.WriteLine("==========================================================");
Console.WriteLine("  DailyMart POS & Billing System - ASP.NET Core API");
Console.WriteLine($"  Listening on: http://localhost:{port}");
Console.WriteLine("  Database: PostgreSQL (pos_billing_db via Npgsql + Dapper)");
Console.WriteLine($"  Health Check: http://localhost:{port}/api/health");
Console.WriteLine("==========================================================");

app.Run();

static string ClientPartitionKey(HttpContext httpContext)
{
    var userId = httpContext.User.FindFirst(System.Security.Claims.ClaimTypes.NameIdentifier)?.Value;
    return userId is not null
        ? $"user:{userId}"
        : $"ip:{httpContext.Connection.RemoteIpAddress?.ToString() ?? "unknown"}";
}

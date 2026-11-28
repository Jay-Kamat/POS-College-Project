using System.Data;
using Dapper;
using Npgsql;

namespace PosBackend.Database;

public class DatabaseMigrator
{
    // Hash that migration 005 assigns to every seeded demo account (published in this repository)
    private const string PublicDemoPasswordHash = "$2a$11$N.Z0iK0KjP2fW43s7zXy8uV1m7zZ7N0a2lXQe6hR4uK8yT0wV6s.u";

    private readonly string _connectionString;
    private readonly bool _skipCreateDatabase;
    private readonly bool _autoMigrate;
    private readonly ILogger<DatabaseMigrator> _logger;

    public DatabaseMigrator(IConfiguration configuration, ILogger<DatabaseMigrator> logger)
    {
        _logger = logger;
        _connectionString = configuration.GetConnectionString("DefaultConnection")
            ?? "Host=localhost;Port=5432;Database=pos_billing_db;Username=postgres;Password=root;Include Error Detail=true";
        _skipCreateDatabase = configuration.GetValue<bool>("Migrations:SkipCreateDatabase", false);
        _autoMigrate = configuration.GetValue<bool>("Migrations:AutoMigrate", true);
    }

    public async Task MigrateAsync()
    {
        if (!_autoMigrate)
        {
            _logger.LogInformation("[DatabaseMigrator] Migrations:AutoMigrate is false. Skipping startup migrations.");
            return;
        }

        try
        {
            if (!_skipCreateDatabase)
            {
                await EnsureDatabaseExistsAsync();
            }
            else
            {
                _logger.LogInformation("[DatabaseMigrator] Migrations:SkipCreateDatabase is true (e.g. Supabase hosted DB). Skipping database creation.");
            }
            await ApplyPendingMigrationsAsync();
            await EnsureSeededUserPasswordsAsync();
        }
        catch (Exception ex)
        {
            _logger.LogError(ex, "[DatabaseMigrator] Database migration check encountered an error: {Message}", ex.Message);
        }
    }

    private async Task EnsureSeededUserPasswordsAsync()
    {
        var envName = Environment.GetEnvironmentVariable("ASPNETCORE_ENVIRONMENT");
        var isProduction = string.Equals(envName, "Production", StringComparison.OrdinalIgnoreCase);

        // In Development/non-Production, seed default demo user hashes only when password_hash is NULL.
        // In Production, use explicitly configured SEED_*_PASSWORD environment variables if present.
        var config = new ConfigurationBuilder()
            .AddEnvironmentVariables()
            .Build();

        var seeds = new[]
        {
            (Email: config["SEED_ADMIN_EMAIL"] ?? "admin@dailymart.in", Password: config["SEED_ADMIN_PASSWORD"] ?? (isProduction ? null : "Admin@Pass123")),
            (Email: config["SEED_MANAGER_EMAIL"] ?? "manager.mumbai@dailymart.in", Password: config["SEED_MANAGER_PASSWORD"] ?? (isProduction ? null : "Manager@Pass123")),
            (Email: config["SEED_CASHIER_EMAIL"] ?? "cashier1@dailymart.in", Password: config["SEED_CASHIER_PASSWORD"] ?? (isProduction ? null : "Cashier@Pass123")),
            (Email: config["SEED_INVENTORY_EMAIL"] ?? "inventory@dailymart.in", Password: config["SEED_INVENTORY_PASSWORD"] ?? (isProduction ? null : "Inventory@Pass123"))
        };

        await using var conn = new NpgsqlConnection(_connectionString);
        await conn.OpenAsync();

        foreach (var seed in seeds)
        {
            if (string.IsNullOrWhiteSpace(seed.Email))
                continue;

            var existingHash = await conn.QueryFirstOrDefaultAsync<string?>(
                "SELECT password_hash FROM users WHERE LOWER(email) = LOWER(@Email) LIMIT 1",
                new { seed.Email }
            );

            // Migration 005 gives every demo account the same hash, which is public in the repository.
            // In Production that hash must never authenticate anyone.
            var hasPublicDemoHash = string.Equals(existingHash, PublicDemoPasswordHash, StringComparison.Ordinal);
            var canSetPassword = string.IsNullOrWhiteSpace(existingHash) || (isProduction && hasPublicDemoHash);

            if (string.IsNullOrWhiteSpace(seed.Password))
            {
                if (isProduction && hasPublicDemoHash)
                {
                    await conn.ExecuteAsync(
                        "UPDATE users SET password_hash = NULL, updated_at = NOW() WHERE LOWER(email) = LOWER(@Email) AND password_hash = @Hash",
                        new { seed.Email, Hash = PublicDemoPasswordHash });
                    _logger.LogWarning("[DatabaseMigrator] Disabled login for {Email}: it still had the public demo password. Set its SEED_*_PASSWORD to enable it.", seed.Email);
                }
                continue;
            }

            if (!canSetPassword)
                continue;

            var hash = BCrypt.Net.BCrypt.HashPassword(seed.Password, 11);
            await conn.ExecuteAsync(@"
                UPDATE users
                SET password_hash = @Hash,
                    failed_attempts = 0,
                    locked_until = NULL,
                    updated_at = NOW()
                WHERE LOWER(email) = LOWER(@Email)
                  AND (password_hash IS NULL OR BTRIM(password_hash) = '' OR password_hash = @PublicHash)
            ", new { Hash = hash, seed.Email, PublicHash = PublicDemoPasswordHash });
        }
    }

    private async Task EnsureDatabaseExistsAsync()
    {
        try
        {
            var csb = new NpgsqlConnectionStringBuilder(_connectionString);
            var targetDb = csb.Database;
            if (string.IsNullOrWhiteSpace(targetDb)) return;

            // Connect to default administrative 'postgres' database to verify if target DB exists
            var adminCsb = new NpgsqlConnectionStringBuilder(_connectionString)
            {
                Database = "postgres"
            };

            await using var adminConn = new NpgsqlConnection(adminCsb.ConnectionString);
            await adminConn.OpenAsync();

            var exists = await adminConn.ExecuteScalarAsync<int>(
                "SELECT COUNT(1) FROM pg_database WHERE datname = @dbName",
                new { dbName = targetDb }
            );

            if (exists == 0)
            {
                _logger.LogInformation("[DatabaseMigrator] Database '{Database}' does not exist. Creating...", targetDb);
                await adminConn.ExecuteAsync($"CREATE DATABASE \"{targetDb}\"");
                _logger.LogInformation("[DatabaseMigrator] Database '{Database}' created successfully.", targetDb);
            }
            else
            {
                _logger.LogInformation("[DatabaseMigrator] Database '{Database}' is available and ready.", targetDb);
            }
        }
        catch (Exception ex)
        {
            _logger.LogWarning("[DatabaseMigrator] Could not verify/create database via admin connection: {Message}", ex.Message);
        }
    }

    private async Task ApplyPendingMigrationsAsync()
    {
        await using var conn = new NpgsqlConnection(_connectionString);
        await conn.OpenAsync();

        // Ensure migration tracking table exists
        await conn.ExecuteAsync(@"
            CREATE TABLE IF NOT EXISTS __migrations_history (
                id SERIAL PRIMARY KEY,
                migration_name VARCHAR(255) NOT NULL UNIQUE,
                applied_at TIMESTAMPTZ DEFAULT NOW()
            );
        ");

        var appliedMigrations = (await conn.QueryAsync<string>("SELECT migration_name FROM __migrations_history"))
            .ToHashSet(StringComparer.OrdinalIgnoreCase);

        // Find migrations folder
        var migrationFolders = new[]
        {
            Path.Combine(AppContext.BaseDirectory, "Database", "Migrations"),
            Path.Combine(Directory.GetCurrentDirectory(), "Database", "Migrations"),
            Path.Combine(Directory.GetCurrentDirectory(), "Backend", "Database", "Migrations")
        };

        var targetFolder = migrationFolders.FirstOrDefault(Directory.Exists);
        if (targetFolder == null)
        {
            _logger.LogWarning("[DatabaseMigrator] No Database/Migrations directory found. Skipping file-based migration run.");
            return;
        }

        var files = Directory.GetFiles(targetFolder, "*.sql")
            .OrderBy(f => Path.GetFileName(f), StringComparer.OrdinalIgnoreCase)
            .ToList();

        if (files.Count == 0)
        {
            _logger.LogInformation("[DatabaseMigrator] No .sql migration files found in {Directory}", targetFolder);
            return;
        }

        foreach (var file in files)
        {
            var fileName = Path.GetFileName(file);
            if (appliedMigrations.Contains(fileName))
            {
                continue;
            }

            _logger.LogInformation("[DatabaseMigrator] Executing migration: {File}", fileName);
            var sql = await File.ReadAllTextAsync(file);

            await using var tx = await conn.BeginTransactionAsync();
            try
            {
                await conn.ExecuteAsync(sql, transaction: tx);
                await conn.ExecuteAsync(
                    "INSERT INTO __migrations_history (migration_name) VALUES (@Name)",
                    new { Name = fileName },
                    transaction: tx
                );
                await tx.CommitAsync();
                _logger.LogInformation("[DatabaseMigrator] Successfully applied migration: {File}", fileName);
            }
            catch (Exception ex)
            {
                await tx.RollbackAsync();
                _logger.LogError(ex, "[DatabaseMigrator] Failed applying migration {File}: {Error}", fileName, ex.Message);
                throw;
            }
        }

        _logger.LogInformation("[DatabaseMigrator] Database schema and migrations are completely up to date.");
    }
}

using System.Data;
using Npgsql;

namespace PosBackend.Data;

public interface IDbConnectionFactory
{
    IDbConnection CreateConnection();
}

public class NpgsqlConnectionFactory : IDbConnectionFactory
{
    private readonly string _connectionString;

    public NpgsqlConnectionFactory(IConfiguration configuration)
    {
        _connectionString = WithIndiaTimeZone(configuration.GetConnectionString("DefaultConnection")
            ?? throw new InvalidOperationException("ConnectionStrings:DefaultConnection is not configured."));
    }

    public IDbConnection CreateConnection()
    {
        var connection = new NpgsqlConnection(_connectionString);
        return connection;
    }

    // Stores bill in India: CURRENT_DATE, ::date and TO_CHAR on timestamps use IST, so a sale at
    // 01:00 IST lands in that day's reports. Timestamps are still stored and returned in UTC.
    internal static string WithIndiaTimeZone(string connectionString)
    {
        var builder = new NpgsqlConnectionStringBuilder(connectionString);
        if (string.IsNullOrWhiteSpace(builder.Timezone)) builder.Timezone = "Asia/Kolkata";
        return builder.ConnectionString;
    }
}

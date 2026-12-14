using System.Net;
using System.Text.Json;
using Microsoft.AspNetCore.Mvc;
using PosBackend.Models;

namespace PosBackend.Middleware;

public class GlobalExceptionMiddleware
{
    private readonly RequestDelegate _next;
    private readonly ILogger<GlobalExceptionMiddleware> _logger;
    private readonly IHostEnvironment _env;

    public GlobalExceptionMiddleware(RequestDelegate next, ILogger<GlobalExceptionMiddleware> logger, IHostEnvironment env)
    {
        _next = next;
        _logger = logger;
        _env = env;
    }

    public async Task InvokeAsync(HttpContext context)
    {
        try
        {
            await _next(context);
        }
        catch (Exception ex)
        {
            _logger.LogError(ex, "Unhandled exception occurred during request execution: {Message}", ex.Message);
            await HandleExceptionAsync(context, ex);
        }
    }

    private async Task HandleExceptionAsync(HttpContext context, Exception ex)
    {
        context.Response.ContentType = "application/problem+json";

        var (statusCode, title, detail) = ex switch
        {
            InsufficientStockException stockEx => (
                (int)HttpStatusCode.Conflict,
                "Insufficient Stock",
                stockEx.Message
            ),
            Npgsql.PostgresException pgEx when pgEx.SqlState == "23505" => (
                (int)HttpStatusCode.Conflict,
                "Duplicate Record Conflict",
                pgEx.ConstraintName switch
                {
                    "idx_products_barcode_store" => "A product with this barcode/number already exists in this store.",
                    "vendors_vendor_code_key" => "A vendor with this vendor code already exists.",
                    "users_email_key" => "A user account with this email address already exists.",
                    "label_units_code_key" => "These packet labels already exist. Use a different batch number for this delivery.",
                    _ => "A record with this unique identifier already exists."
                }
            ),
            // Bad input that only the database caught (text too long, number out of range, missing or unknown reference)
            Npgsql.PostgresException pgEx when pgEx.SqlState is "22001" or "22003" or "22P02" or "23502" or "23503" or "23514" => (
                (int)HttpStatusCode.BadRequest,
                "Invalid Input",
                pgEx.SqlState switch
                {
                    "22001" => "One of the text fields is too long.",
                    "22003" => "One of the numbers is too large.",
                    "23502" => "A required field is missing.",
                    "23503" => "The request refers to a record that does not exist.",
                    _ => "One of the values is not valid."
                }
            ),
            UnauthorizedAccessException => (
                (int)HttpStatusCode.Forbidden,
                "Forbidden",
                "You do not possess the required permissions to perform this operation."
            ),
            KeyNotFoundException notFoundEx => (
                (int)HttpStatusCode.NotFound,
                "Resource Not Found",
                notFoundEx.Message
            ),
            InvalidOperationException invalidOp => (
                (int)HttpStatusCode.BadRequest,
                "Invalid Business Operation",
                invalidOp.Message
            ),
            ArgumentException argEx => (
                (int)HttpStatusCode.BadRequest,
                "Invalid Parameter",
                argEx.Message
            ),
            _ => (
                (int)HttpStatusCode.InternalServerError,
                "Internal Server Error",
                _env.IsDevelopment() ? ex.ToString() : "An unexpected internal server error occurred. Please contact system support."
            )
        };

        context.Response.StatusCode = statusCode;

        var problemDetails = new ProblemDetails
        {
            Status = statusCode,
            Title = title,
            Detail = detail,
            Instance = context.Request.Path,
            Extensions =
            {
                ["traceId"] = context.TraceIdentifier,
                ["timestamp"] = DateTime.UtcNow
            }
        };

        var json = JsonSerializer.Serialize(problemDetails);
        await context.Response.WriteAsync(json);
    }
}

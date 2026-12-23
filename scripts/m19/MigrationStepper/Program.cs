// Rehearsal-only tool: positions a disposable database at any migration in the
// compiled history. Production upgrades use the API entry point (--migrate).
using HarborOps.Infrastructure.Persistence;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;

var connection = Environment.GetEnvironmentVariable("STEPPER_DB")
    ?? "Host=localhost;Database=unused;Username=unused";
await using var database = new HarborOpsDbContext(
    new DbContextOptionsBuilder<HarborOpsDbContext>().UseNpgsql(connection).Options);
switch (args)
{
    case ["list"]:
        foreach (var id in database.Database.GetMigrations()) Console.WriteLine(id);
        return 0;
    case ["model-check"]:
        return database.Database.HasPendingModelChanges() ? 1 : 0;
    case ["to", var target]:
        await database.GetService<IMigrator>().MigrateAsync(target);
        return 0;
    default:
        Console.Error.WriteLine("usage: list | model-check | to <migration-id|0>");
        return 2;
}

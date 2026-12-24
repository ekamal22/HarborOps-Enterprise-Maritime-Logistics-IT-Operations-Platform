using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;

namespace HarborOps.Infrastructure.Persistence.Migrations;

// The accepted M16 audit policy limits mutation metadata to an operation name and
// allowlisted changed field names, never field values. The M13 grant function wrote
// the boolean grant value under "enabled". The decision is now carried by the
// operation name ("grant" or "revoke"). Existing append-only audit rows are not
// rewritten. Only the metadata expression of the function changes, so ownership,
// grants and the fixed search path are preserved.
[DbContext(typeof(HarborOpsDbContext))]
[Migration("20261224130000_M13GrantAuditMetadata")]
public sealed class M13GrantAuditMetadata : Migration
{
    private const string ValueMetadata = "jsonb_build_object('enabled',p_enabled)";

    private const string OperationMetadata =
        "jsonb_build_object('operation',CASE WHEN p_enabled THEN 'grant' ELSE 'revoke' END," +
        "'changedFields',jsonb_build_array())";

    protected override void Up(MigrationBuilder migrationBuilder) =>
        migrationBuilder.Sql(Rewrite(ValueMetadata, OperationMetadata));

    protected override void Down(MigrationBuilder migrationBuilder) =>
        migrationBuilder.Sql(Rewrite(OperationMetadata, ValueMetadata));

    private static string Rewrite(string expected, string replacement) => $"""
        DO $rewrite$
        DECLARE definition text:=pg_get_functiondef(
            'm13_set_auditor_grant(uuid,uuid,uuid,uuid,boolean)'::regprocedure);
        BEGIN
            IF position($expected${expected}$expected$ IN definition)=0 THEN
                RAISE EXCEPTION 'Unexpected m13_set_auditor_grant definition';
            END IF;
            EXECUTE replace(definition,
                $expected${expected}$expected$,
                $replacement${replacement}$replacement$);
        END $rewrite$;
        """;
}

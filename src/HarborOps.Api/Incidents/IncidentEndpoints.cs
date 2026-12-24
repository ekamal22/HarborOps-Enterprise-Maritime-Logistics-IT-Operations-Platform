using System.Text.Json;
using System.Text.Json.Serialization;
using HarborOps.Api.Authentication;
using HarborOps.Api.Observability;
using Microsoft.Extensions.Diagnostics.HealthChecks;
using HarborOps.Infrastructure.Identity;
using HarborOps.Infrastructure.Incidents;
using Microsoft.AspNetCore.Antiforgery;
using Microsoft.EntityFrameworkCore;
using Npgsql;

namespace HarborOps.Api.Incidents;

public sealed record IncidentGrantInput(DateTimeOffset ExpiresAtUtc);
public sealed record IncidentRevokeInput(long ExpectedVersion);

public static class IncidentEndpoints
{
    private const int MaximumBodyBytes = 8192;
    private static readonly JsonSerializerOptions BodyOptions = new(JsonSerializerDefaults.Web)
    {
        UnmappedMemberHandling = JsonUnmappedMemberHandling.Disallow,
        MaxDepth = 12,
        AllowTrailingCommas = false,
        ReadCommentHandling = JsonCommentHandling.Disallow
    };

    private static CurrentSession Session(HttpContext context) =>
        (CurrentSession)context.Items["IdentitySession"]!;

    private static IResult Failure(HttpContext context,int status,string code,string message) =>
        Results.Json(new { code, message, correlationId = context.Items["CorrelationId"] },
            statusCode: status);

    private static bool Id(string? value,out Guid result) =>
        Guid.TryParse(value,out result) && result != Guid.Empty;

    private static bool OperationId(HttpContext context,out Guid result)
    {
        result = default;
        var header = context.Request.Headers["X-HarborOps-Operation-Id"];
        return header.Count == 1 && Id(header.ToString(),out result);
    }

    private static async Task<T?> Body<T>(HttpContext context) where T : class
    {
        var type=context.Request.ContentType ?? "";
        if (!type.Equals("application/json",StringComparison.OrdinalIgnoreCase) &&
            !type.StartsWith("application/json;",StringComparison.OrdinalIgnoreCase))
            return null;
        if (context.Request.ContentLength is > MaximumBodyBytes or <= 0) return null;
        var data = new byte[MaximumBodyBytes+1];
        var read=0;
        try
        {
            while(read < data.Length)
            {
                var count=await context.Request.Body.ReadAsync(
                    data.AsMemory(read,data.Length-read),context.RequestAborted);
                if(count==0)break;
                read+=count;
            }
            if(read is 0 or > MaximumBodyBytes)return null;
            return JsonSerializer.Deserialize<T>(data.AsSpan(0,read),BodyOptions);
        }
        catch(JsonException) { return null; }
        catch(ArgumentException) { return null; }
    }

    private static async Task<bool> MutationAllowed(HttpContext ctx,IAntiforgery anti) =>
        AuthenticationSetup.IsAllowedTransport(ctx,
            ctx.RequestServices.GetRequiredService<IConfiguration>()) &&
        await AuthenticationSetup.ValidMutationAsync(ctx,anti);

    private static async Task<IResult> Guarded(HttpContext ctx,Func<Task<IResult>> work)
    {
        ctx.Response.Headers.CacheControl="no-store";
        // The same server correlation value reaches the M16 audit entries written in the transaction.
        ctx.RequestServices.GetRequiredService<IncidentCorrelation>().Value =
            ctx.Items["CorrelationId"]?.ToString();
        try { return await work(); }
        catch (IncidentRequestException ex) {
            return Failure(ctx,ex.Status,ex.Code,ex.Status==404?"Resource not found":
                ex.Status==409&&ex.Code=="recovery_unsupported"?"Recovery verification is not available for this service":
                ex.Status==409&&ex.Code=="contradictory_evidence"?"Later evidence reports the service degraded or unavailable":
                ex.Status==409?"The incident changed or the operation conflicts with its current state":
                "The requested incident action is not permitted");
        }
        catch (ArgumentException) { return Failure(ctx,400,"invalid_request","Invalid incident request"); }
        catch (DbUpdateException) { return Failure(ctx,503,"dependency_unavailable","Incident storage unavailable"); }
        catch (NpgsqlException) { return Failure(ctx,503,"dependency_unavailable","Incident storage unavailable"); }
        catch (TimeoutException) { return Failure(ctx,503,"dependency_unavailable","Incident storage unavailable"); }
    }

    public static void MapIncidentEndpoints(this WebApplication app)
    {
        // M18 is never activated in a retained/default deployment by migration alone.
        if (!app.Configuration.GetValue<bool>("M18:EnableIncidents")) return;
        var root=app.MapGroup("/api/v1/organizations/{organizationId}/incidents")
            .RequireAuthorization().RequireRateLimiting("m18-incidents");

        root.MapGet("",(string organizationId,HttpContext ctx,IncidentStore store,
            IncidentCursorCodec codec)=>
            Guarded(ctx,async()=>
            {
                if(!Id(organizationId,out var org))
                    return Failure(ctx,400,"invalid_request","Invalid incident request");
                var query=ctx.Request.Query;
                if(query.Keys.Any(k=>k is not ("limit" or "cursor")) ||
                    query.Any(x=>x.Value.Count!=1))
                    return Failure(ctx,400,"invalid_request","Invalid incident filter");
                var limit=25;
                if(query.ContainsKey("limit")&&
                    (!int.TryParse(query["limit"],out limit)||limit is <1 or >100))
                    return Failure(ctx,400,"invalid_request","Invalid incident limit");
                var current=Session(ctx);
                var now=DateTimeOffset.UtcNow;
                var asOf=now;
                DateTimeOffset? afterAt=null;
                Guid? afterId=null;
                var cursorToken=query["cursor"].ToString();
                if(query.ContainsKey("cursor"))
                {
                    if(!codec.TryDecode(cursorToken,org,current.UserId,current.SessionId,now,
                        out var cursor)||cursor is null)
                        return Failure(ctx,409,"stale_or_invalid_cursor","Restart this incident list");
                    asOf=cursor.AsOfUtc;
                    afterAt=cursor.AfterCreatedUtc;
                    afterId=cursor.AfterId;
                }
                var page=await store.PageAsync(current,org,limit,asOf,afterAt,afterId,
                    ctx.RequestAborted);
                var next=page.NextId.HasValue && page.NextAfterUtc.HasValue
                    ? codec.Encode(org,current.UserId,current.SessionId,asOf,
                        page.NextAfterUtc.Value,page.NextId.Value,now)
                    : null;
                return Results.Ok(new { incidents=page.Incidents, nextCursor=next });
            }));

        root.MapGet("/{incidentId}",(string organizationId,string incidentId,
            HttpContext ctx,IncidentStore store)=>
            Guarded(ctx,async()=>
            {
                if(!Id(organizationId,out var org)||!Id(incidentId,out var id))
                    return Failure(ctx,400,"invalid_request","Invalid incident request");
                var item=await store.GetAsync(Session(ctx),org,id,true,ctx.RequestAborted);
                return Results.Ok(item);
            }));

        // A read-only, server-issued preview of the one finite service observation M17 can supply.
        // Viewing it never creates an incident; a human must confirm it through the create route.
        root.MapGet("/m17-prefill",(string organizationId,HttpContext ctx,IncidentStore store,
            IncidentPrefillCodec codec)=>
            Guarded(ctx,async()=>
            {
                if(!Id(organizationId,out var org))
                    return Failure(ctx,400,"invalid_request","Invalid incident request");
                var query=ctx.Request.Query;
                if(query.Keys.Any(k=>k!="service")||query.Any(x=>x.Value.Count!=1)||
                    (query.ContainsKey("service")&&query["service"]!="database"))
                    return Failure(ctx,400,"invalid_request","Invalid incident request");
                var current=Session(ctx);
                await store.AuthorizeAsync(current,org,
                    HarborOps.Domain.Organizations.OrganizationPermission.CreateIncident,ctx.RequestAborted);
                var signal=M17Telemetry.CurrentDatabaseSignal();
                var now=DateTimeOffset.UtcNow;
                var (token,expires)=codec.Encode(org,current.UserId,current.SessionId,"database",
                    signal.Status,signal.ObservedAtUtc,now);
                return Results.Ok(new
                {
                    serviceCode="database", observationCode="database_readiness",
                    status=signal.Status, observedAtUtc=signal.ObservedAtUtc,
                    statusIsCurrent=signal.Status!="unknown",
                    suggestedTitle="Database readiness "+signal.Status,
                    prefillToken=token, expiresAtUtc=expires
                });
            }));

        root.MapPost("",(string organizationId,HttpContext ctx,
            IAntiforgery anti,IncidentStore store,IncidentPrefillCodec codec)=>
            Guarded(ctx,async()=>
            {
                if(!await MutationAllowed(ctx,anti))
                    return Failure(ctx,403,"csrf_invalid","Request validation failed");
                if(!Id(organizationId,out var org)||!OperationId(ctx,out var operation))
                    return Failure(ctx,400,"invalid_request","Invalid incident request");
                var input=await Body<IncidentCreate>(ctx);
                if(input is null)return Failure(ctx,400,"invalid_request","Invalid incident request");
                IncidentPrefill? prefill=null;
                var expired=false;
                if(input.PrefillToken is not null)
                {
                    var actor=Session(ctx);
                    if(!codec.TryDecode(input.PrefillToken,org,actor.UserId,actor.SessionId,
                        DateTimeOffset.UtcNow,out prefill))
                    {
                        // A retry after the preview expired must still find its committed
                        // create. The store refuses to create anything new from it.
                        if(!codec.TryDecode(input.PrefillToken,org,actor.UserId,actor.SessionId,
                            DateTimeOffset.UtcNow,out prefill,allowExpired:true))
                            return Failure(ctx,400,"invalid_request","Invalid incident request");
                        expired=true;
                    }
                }
                var value=await store.CreateAsync(Session(ctx),org,input,operation,prefill,ctx.RequestAborted,expired);
                return Results.Json(value.Incident,
                    statusCode:value.Replayed?200:201);
            }));

        root.MapPost("/{incidentId}/transitions",
            (string organizationId,string incidentId,HttpContext ctx,
                IAntiforgery anti,IncidentStore store)=>
            Guarded(ctx,async()=>
            {
                if(!await MutationAllowed(ctx,anti))
                    return Failure(ctx,403,"csrf_invalid","Request validation failed");
                if(!Id(organizationId,out var org)||!Id(incidentId,out var id)||
                    !OperationId(ctx,out var operation))
                    return Failure(ctx,400,"invalid_request","Invalid incident request");
                var input=await Body<IncidentTransition>(ctx);
                if(input is null)return Failure(ctx,400,"invalid_request","Invalid incident request");
                return Results.Ok((await store.TransitionAsync(Session(ctx),org,id,input,
                    operation,false,ctx.RequestAborted)).Incident);
            }));

        root.MapPost("/{incidentId}/reopen",
            (string organizationId,string incidentId,HttpContext ctx,
                IAntiforgery anti,IncidentStore store)=>
            Guarded(ctx,async()=>
            {
                if(!await MutationAllowed(ctx,anti))
                    return Failure(ctx,403,"csrf_invalid","Request validation failed");
                if(!Id(organizationId,out var org)||!Id(incidentId,out var id)||
                    !OperationId(ctx,out var operation))
                    return Failure(ctx,400,"invalid_request","Invalid incident request");
                var input=await Body<IncidentTransition>(ctx);
                if(input is null)return Failure(ctx,400,"invalid_request","Invalid incident request");
                return Results.Ok((await store.TransitionAsync(Session(ctx),org,id,input,
                    operation,true,ctx.RequestAborted)).Incident);
            }));

        root.MapPatch("/{incidentId}/impact",(string organizationId,string incidentId,
            HttpContext ctx,IAntiforgery anti,IncidentStore store)=>
            Guarded(ctx,async()=>
            {
                if(!await MutationAllowed(ctx,anti))
                    return Failure(ctx,403,"csrf_invalid","Request validation failed");
                if(!Id(organizationId,out var org)||!Id(incidentId,out var id)||
                    !OperationId(ctx,out var operation))
                    return Failure(ctx,400,"invalid_request","Invalid incident request");
                var input=await Body<IncidentImpactUpdate>(ctx);
                if(input is null)return Failure(ctx,400,"invalid_request","Invalid incident request");
                return Results.Ok((await store.ReportImpactAsync(Session(ctx),org,id,
                    input,operation,ctx.RequestAborted)).Incident);
            }));

        root.MapPatch("/{incidentId}/severity",(string organizationId,string incidentId,
            HttpContext ctx,IAntiforgery anti,IncidentStore store)=>
            Guarded(ctx,async()=>
            {
                if(!await MutationAllowed(ctx,anti))
                    return Failure(ctx,403,"csrf_invalid","Request validation failed");
                if(!Id(organizationId,out var org)||!Id(incidentId,out var id)||
                    !OperationId(ctx,out var operation))
                    return Failure(ctx,400,"invalid_request","Invalid incident request");
                var input=await Body<IncidentSeverityUpdate>(ctx);
                if(input is null)return Failure(ctx,400,"invalid_request","Invalid incident request");
                return Results.Ok((await store.ReclassifySeverityAsync(Session(ctx),org,id,
                    input,operation,ctx.RequestAborted)).Incident);
            }));

        root.MapGet("/{incidentId}/summary",(string organizationId,string incidentId,
            HttpContext ctx,IncidentStore store)=>
            Guarded(ctx,async()=>
            {
                if(!Id(organizationId,out var org)||!Id(incidentId,out var id))
                    return Failure(ctx,400,"invalid_request","Invalid incident request");
                return Results.Ok(await store.GetAsync(Session(ctx),org,id,false,ctx.RequestAborted));
            }));

        root.MapGet("/{incidentId}/history",(string organizationId,string incidentId,
            HttpContext ctx,IncidentStore store)=>
            Guarded(ctx,async()=>
            {
                if(!Id(organizationId,out var org)||!Id(incidentId,out var id))
                    return Failure(ctx,400,"invalid_request","Invalid incident request");
                var query=ctx.Request.Query;
                if(query.Keys.Any(k=>k is not ("beforeSeq" or "notesBefore" or "evidenceBefore"))||
                    query.Any(x=>x.Value.Count!=1))
                    return Failure(ctx,400,"invalid_request","Invalid incident history cursor");
                long? before=null;
                if(query.ContainsKey("beforeSeq"))
                {
                    if(!long.TryParse(query["beforeSeq"],out var sequence)||sequence<1)
                        return Failure(ctx,400,"invalid_request","Invalid incident history cursor");
                    before=sequence;
                }
                Guid? notesBefore=null,evidenceBefore=null;
                if(query.ContainsKey("notesBefore"))
                {
                    if(!Id(query["notesBefore"].ToString(),out var note))
                        return Failure(ctx,400,"invalid_request","Invalid incident history cursor");
                    notesBefore=note;
                }
                if(query.ContainsKey("evidenceBefore"))
                {
                    if(!Id(query["evidenceBefore"].ToString(),out var evidence))
                        return Failure(ctx,400,"invalid_request","Invalid incident history cursor");
                    evidenceBefore=evidence;
                }
                return Results.Ok(await store.HistoryAsync(Session(ctx),org,id,
                    ctx.RequestAborted,before,notesBefore,evidenceBefore));
            }));

        root.MapPost("/{incidentId}/actions",(string organizationId,string incidentId,
            HttpContext ctx,IAntiforgery anti,IncidentStore store)=>
            Guarded(ctx,async()=>
            {
                if(!await MutationAllowed(ctx,anti))
                    return Failure(ctx,403,"csrf_invalid","Request validation failed");
                if(!Id(organizationId,out var org)||!Id(incidentId,out var id)||
                    !OperationId(ctx,out var operation))
                    return Failure(ctx,400,"invalid_request","Invalid incident request");
                var input=await Body<IncidentActionCreate>(ctx);
                if(input is null)return Failure(ctx,400,"invalid_request","Invalid incident request");
                return Results.Ok((await store.AddActionAsync(Session(ctx),org,id,input,
                    operation,ctx.RequestAborted)).Incident);
            }));

        root.MapPatch("/{incidentId}/actions/{actionId}",(string organizationId,string incidentId,
            string actionId,HttpContext ctx,IAntiforgery anti,IncidentStore store)=>
            Guarded(ctx,async()=>
            {
                if(!await MutationAllowed(ctx,anti))
                    return Failure(ctx,403,"csrf_invalid","Request validation failed");
                if(!Id(organizationId,out var org)||!Id(incidentId,out var id)||
                    !Id(actionId,out var action)||!OperationId(ctx,out var operation))
                    return Failure(ctx,400,"invalid_request","Invalid incident request");
                var input=await Body<IncidentActionUpdate>(ctx);
                if(input is null||input.ActionId!=action)
                    return Failure(ctx,400,"invalid_request","Invalid incident request");
                return Results.Ok((await store.UpdateActionAsync(Session(ctx),org,id,input,
                    operation,ctx.RequestAborted)).Incident);
            }));

        root.MapPost("/{incidentId}/evidence",(string organizationId,string incidentId,
            HttpContext ctx,IAntiforgery anti,IncidentStore store)=>
            Guarded(ctx,async()=>
            {
                if(!await MutationAllowed(ctx,anti))
                    return Failure(ctx,403,"csrf_invalid","Request validation failed");
                if(!Id(organizationId,out var org)||!Id(incidentId,out var id)||
                    !OperationId(ctx,out var operation))
                    return Failure(ctx,400,"invalid_request","Invalid incident request");
                var input=await Body<IncidentObservation>(ctx);
                if(input is null)return Failure(ctx,400,"invalid_request","Invalid incident request");
                return Results.Ok((await store.AddObservationAsync(Session(ctx),org,id,input,
                    operation,ctx.RequestAborted)).Incident);
            }));

        root.MapPost("/{incidentId}/m17-snapshot",(string organizationId,string incidentId,
            HttpContext ctx,IAntiforgery anti,IncidentStore store)=>
            Guarded(ctx,async()=>
            {
                if(!await MutationAllowed(ctx,anti))
                    return Failure(ctx,403,"csrf_invalid","Request validation failed");
                if(!Id(organizationId,out var org)||!Id(incidentId,out var id)||
                    !OperationId(ctx,out var operation))
                    return Failure(ctx,400,"invalid_request","Invalid incident request");
                var input=await Body<IncidentSnapshotInput>(ctx);
                if(input is null)return Failure(ctx,400,"invalid_request","Invalid incident request");
                var signal=M17Telemetry.CurrentDatabaseSignal();
                return Results.Ok((await store.CaptureSafeSnapshotAsync(Session(ctx),org,id,
                    input,operation,signal.Status,signal.ObservedAtUtc,ctx.RequestAborted)).Incident);
            }));

        root.MapPost("/{incidentId}/root-cause",(string organizationId,string incidentId,
            HttpContext ctx,IAntiforgery anti,IncidentStore store)=>
            Guarded(ctx,async()=>
            {
                if(!await MutationAllowed(ctx,anti))
                    return Failure(ctx,403,"csrf_invalid","Request validation failed");
                if(!Id(organizationId,out var org)||!Id(incidentId,out var id)||
                    !OperationId(ctx,out var operation))
                    return Failure(ctx,400,"invalid_request","Invalid incident request");
                var input=await Body<IncidentRootCauseInput>(ctx);
                if(input is null)return Failure(ctx,400,"invalid_request","Invalid incident request");
                return Results.Ok((await store.RecordRootCauseAsync(Session(ctx),org,id,
                    input,operation,ctx.RequestAborted)).Incident);
            }));

        root.MapPost("/{incidentId}/recovery",(string organizationId,string incidentId,
            HttpContext ctx,IAntiforgery anti,IncidentStore store,HealthCheckService checks)=>
            Guarded(ctx,async()=>
            {
                if(!await MutationAllowed(ctx,anti))
                    return Failure(ctx,403,"csrf_invalid","Request validation failed");
                if(!Id(organizationId,out var org)||!Id(incidentId,out var id)||
                    !OperationId(ctx,out var operation))
                    return Failure(ctx,400,"invalid_request","Invalid incident request");
                var input=await Body<IncidentRecoveryInput>(ctx);
                if(input is null)return Failure(ctx,400,"invalid_request","Invalid incident request");
                // Check current technical permission before running the bounded health probe.
                _ = await store.GetAsync(Session(ctx),org,id,true,ctx.RequestAborted);
                // The existing bounded database readiness check is an actual
                // server-executed witness, not a browser-supplied success flag.
                var probe=await checks.CheckHealthAsync(
                    x=>x.Tags.Contains("ready"),ctx.RequestAborted);
                if(probe.Status!=HealthStatus.Healthy)
                {
                    var committed=await store.FindRecoveryReplayAsync(Session(ctx),org,id,
                        input,operation,ctx.RequestAborted);
                    return committed is not null ? Results.Ok(committed)
                        : Failure(ctx,409,"recovery_not_verified","Recovery is not verified");
                }
                return Results.Ok((await store.RecordRecoveryAsync(Session(ctx),org,id,
                    input,operation,ctx.RequestAborted)).Incident);
            }));

        root.MapGet("/read-grants",(string organizationId,HttpContext ctx,IncidentStore store)=>
            Guarded(ctx,async()=>
            {
                if(!Id(organizationId,out var org))
                    return Failure(ctx,400,"invalid_request","Invalid incident request");
                if(ctx.Request.Query.Count>0)
                    return Failure(ctx,400,"invalid_request","Invalid incident filter");
                return Results.Ok(new { grants=await store.ListReadGrantsAsync(Session(ctx),org,ctx.RequestAborted) });
            }));

        root.MapPut("/read-grants/{recipientId}",(string organizationId,string recipientId,
            HttpContext ctx,IAntiforgery anti,IncidentStore store)=>
            Guarded(ctx,async()=>
            {
                if(!await MutationAllowed(ctx,anti))
                    return Failure(ctx,403,"csrf_invalid","Request validation failed");
                if(!Id(organizationId,out var org)||!Id(recipientId,out var recipient))
                    return Failure(ctx,400,"invalid_request","Invalid incident request");
                var input=await Body<IncidentGrantInput>(ctx);
                if(input is null)return Failure(ctx,400,"invalid_request","Invalid incident request");
                return Results.Ok(await store.GrantReadAsync(Session(ctx),org,recipient,
                    input.ExpiresAtUtc,ctx.RequestAborted));
            }));

        root.MapDelete("/read-grants/{recipientId}",(string organizationId,string recipientId,
            HttpContext ctx,IAntiforgery anti,IncidentStore store)=>
            Guarded(ctx,async()=>
            {
                if(!await MutationAllowed(ctx,anti))
                    return Failure(ctx,403,"csrf_invalid","Request validation failed");
                if(!Id(organizationId,out var org)||!Id(recipientId,out var recipient))
                    return Failure(ctx,400,"invalid_request","Invalid incident request");
                var input=await Body<IncidentRevokeInput>(ctx);
                if(input is null)return Failure(ctx,400,"invalid_request","Invalid incident request");
                return Results.Ok(await store.RevokeReadAsync(Session(ctx),org,recipient,
                    input.ExpectedVersion,ctx.RequestAborted));
            }));

        root.MapPost("/{incidentId}/notes",
            (string organizationId,string incidentId,HttpContext ctx,
                IAntiforgery anti,IncidentStore store)=>
            Guarded(ctx,async()=>
            {
                if(!await MutationAllowed(ctx,anti))
                    return Failure(ctx,403,"csrf_invalid","Request validation failed");
                if(!Id(organizationId,out var org)||!Id(incidentId,out var id)||
                    !OperationId(ctx,out var operation))
                    return Failure(ctx,400,"invalid_request","Invalid incident request");
                var input=await Body<IncidentNoteInput>(ctx);
                if(input is null)return Failure(ctx,400,"invalid_request","Invalid incident request");
                return Results.Ok((await store.AddNoteAsync(Session(ctx),org,id,input,
                    operation,ctx.RequestAborted)).Incident);
            }));

        root.MapPatch("/{incidentId}/assignment",
            (string organizationId,string incidentId,HttpContext ctx,
                IAntiforgery anti,IncidentStore store)=>
            Guarded(ctx,async()=>
            {
                if(!await MutationAllowed(ctx,anti))
                    return Failure(ctx,403,"csrf_invalid","Request validation failed");
                if(!Id(organizationId,out var org)||!Id(incidentId,out var id)||
                    !OperationId(ctx,out var operation))
                    return Failure(ctx,400,"invalid_request","Invalid incident request");
                var input=await Body<IncidentAssignment>(ctx);
                if(input is null)return Failure(ctx,400,"invalid_request","Invalid incident request");
                return Results.Ok((await store.AssignAsync(Session(ctx),org,id,input,
                    operation,ctx.RequestAborted)).Incident);
            }));
    }
}

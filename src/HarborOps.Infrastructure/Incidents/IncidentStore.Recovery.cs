using HarborOps.Domain.Incidents;
using HarborOps.Domain.Organizations;
using HarborOps.Infrastructure.Identity;

namespace HarborOps.Infrastructure.Incidents;

// An omitted root cause means the responder supplied none.
public sealed record IncidentRecoveryInput(long ExpectedVersion, string? RootCauseCode = null);
public sealed record IncidentSnapshotInput(long ExpectedVersion);
public sealed record IncidentRootCauseInput(long ExpectedVersion, string RootCauseCode);

public sealed partial class IncidentStore
{
    // The placeholder for "not yet known". It never replaces a cause that somebody recorded.
    private const string UnknownRootCause="undetermined";
    private static bool HasRecordedCause(string? cause) => cause is not (null or UnknownRootCause);

    public Task<IncidentChangeResult> RecordRecoveryAsync(CurrentSession actor,Guid org,
        Guid id,IncidentRecoveryInput input,Guid operationKey,CancellationToken ct)
    {
        if(id==Guid.Empty||input.ExpectedVersion<1)throw Invalid();
        var supplied=IncidentPolicy.Reason(input.RootCauseCode ?? UnknownRootCause);
        var hash=RecoveryDigest(id,input.ExpectedVersion,supplied);
        return Scoped(actor,org,OrganizationPermission.ManageIncidentLifecycle,
            async(conn,tx,role,token)=>
            {
                var existing=await Reserve(conn,tx,actor,org,operationKey,"Recovery",hash,token);
                if(existing.HasValue)
                    return new IncidentChangeResult(await Read(conn,tx,org,existing.Value,false,token),true);
                var current=await Read(conn,tx,org,id,true,token);
                // Only services with a server-executable probe can be verified. The rest stay open until
                // a separately approved verification route exists; say so instead of a generic conflict.
                if(current.ServiceCode is not ("api" or "database"))
                    throw new IncidentRequestException(409,"recovery_unsupported");
                if(current.Version!=input.ExpectedVersion||current.State!="Monitoring")throw Conflict();
                await RequireEligibleAssignee(conn,tx,org,current.AssignedTo,token);
                var cause=supplied==UnknownRootCause && HasRecordedCause(current.RootCauseCode)
                    ? current.RootCauseCode! : supplied;

                // These are verifiable conditions, not flags supplied by the browser.
                long count, first, last;
                await using(var check=Command(conn,tx,"""
                    SELECT count(*),coalesce(min(sequence),0),coalesce(max(sequence),0)
                    FROM it_incident_events WHERE organization_id=@org AND incident_id=@id
                    """,("org",org),("id",id)))
                await using(var reader=await check.ExecuteReaderAsync(token))
                {
                    if(!await reader.ReadAsync(token))throw Conflict();
                    count=reader.GetInt64(0);first=reader.GetInt64(1);last=reader.GetInt64(2);
                }
                if(count!=current.Version||first!=1||last!=current.Version)throw Conflict();
                // Every corrective action must have a gap-free history that ends at its current
                // version; a mismatch means the action register cannot be trusted for closure.
                await using(var actionHistory=Command(conn,tx,"""
                    SELECT count(*) FROM it_incident_actions a
                    WHERE a.organization_id=@org AND a.incident_id=@id
                      AND a.version IS DISTINCT FROM (
                        SELECT count(*) FROM it_incident_action_events e
                        WHERE e.organization_id=a.organization_id AND e.action_id=a.id)
                    """,("org",org),("id",id)))
                    if(Convert.ToInt64(await actionHistory.ExecuteScalarAsync(token))!=0)throw Conflict();

                bool actions;
                await using(var pending=Command(conn,tx,"""
                    SELECT EXISTS(SELECT 1 FROM it_incident_actions
                    WHERE organization_id=@org AND incident_id=@id
                      AND state NOT IN('Verified','Cancelled'))
                    """,("org",org),("id",id)))
                    actions=!Convert.ToBoolean(await pending.ExecuteScalarAsync(token));

                Guid? firstEvidence=null;
                var observedAt=DateTimeOffset.UtcNow;
                foreach(var code in new[]{ReadinessCode(current.ServiceCode),"incident_history_integrity_verified"})
                {
                    var eid=Guid.NewGuid();firstEvidence ??= eid;
                    await using var evidence=Command(conn,tx,"""
                        INSERT INTO it_incident_evidence(id,organization_id,incident_id,kind,
                            service_code,observation_code,source_status,observed_at_utc,
                            correlation_digest,actor_user_id)
                        VALUES(@eid,@org,@id,'RecoveryProbe',@service,@code,'healthy',@at,@digest,@actor)
                        """,("eid",eid),("org",org),("id",id),("service",current.ServiceCode),
                        ("code",code),("at",Micro(observedAt)),
                        ("digest",EvidenceDigest(id,current.ServiceCode,"healthy",observedAt)),
                        ("actor",actor.UserId));
                    if(await evidence.ExecuteNonQueryAsync(token)!=1)throw Conflict();
                }

                var version=current.Version+1;
                await using(var update=Command(conn,tx,"""
                    UPDATE it_incidents SET root_cause_code=@cause,recovery_verified=true,
                        integrity_verified=true,actions_dispositioned=@actions,
                        recovery_verified_at_utc=clock_timestamp(),
                        version=@new,updated_at_utc=now()
                    WHERE organization_id=@org AND id=@id AND version=@old
                    """,("cause",cause),("actions",actions),("new",version),
                    ("org",org),("id",id),("old",current.Version)))
                    if(await update.ExecuteNonQueryAsync(token)!=1)throw Conflict();
                await Event(conn,tx,org,id,actor.UserId,version,"RecoveryVerified",
                    current.State,current.State,"verified_recovery",token,firstEvidence,
                    current.RootCauseCode,cause);
                await FinalizeOperation(conn,tx,actor,org,operationKey,id,version,token);
                return new IncidentChangeResult(await Read(conn,tx,org,id,false,token),false);
            },ct);
    }

    // FR-020: the root cause is tracked for every service, including those without a recovery
    // probe. Recording it never marks anything recovered.
    public Task<IncidentChangeResult> RecordRootCauseAsync(CurrentSession actor,Guid org,
        Guid id,IncidentRootCauseInput input,Guid operationKey,CancellationToken ct)
    {
        if(id==Guid.Empty||input.ExpectedVersion<1)throw Invalid();
        var cause=IncidentPolicy.Reason(input.RootCauseCode);
        var hash=Digest($"{id:D}|{input.ExpectedVersion}|{cause}");
        return Scoped(actor,org,OrganizationPermission.ManageIncidentLifecycle,
            async(conn,tx,role,token)=>
            {
                var existing=await Reserve(conn,tx,actor,org,operationKey,"RootCause",hash,token);
                if(existing.HasValue)
                    return new IncidentChangeResult(await Read(conn,tx,org,existing.Value,false,token),true);
                var current=await Read(conn,tx,org,id,true,token);
                if(current.Version!=input.ExpectedVersion||current.State is "Resolved" or "Closed"||
                    current.RootCauseCode==cause||
                    (cause==UnknownRootCause && HasRecordedCause(current.RootCauseCode)))throw Conflict();
                var version=current.Version+1;
                await using(var update=Command(conn,tx,"""
                    UPDATE it_incidents SET root_cause_code=@cause,version=@new,updated_at_utc=now()
                    WHERE organization_id=@org AND id=@id AND version=@old
                    """,("cause",cause),("new",version),("org",org),("id",id),("old",current.Version)))
                    if(await update.ExecuteNonQueryAsync(token)!=1)throw Conflict();
                await Event(conn,tx,org,id,actor.UserId,version,"RootCauseRecorded",
                    current.State,current.State,"root_cause_classified",token,
                    priorValue:current.RootCauseCode,newValue:cause);
                await FinalizeOperation(conn,tx,actor,org,operationKey,id,version,token);
                return new IncidentChangeResult(await Read(conn,tx,org,id,false,token),false);
            },ct);
    }

    private static string RecoveryDigest(Guid id,long expectedVersion,string cause) =>
        Digest($"{id:D}|{expectedVersion}|{cause}");

    // A retry of an already committed recovery command must replay even when the service has
    // degraded again since. This never writes and returns null when nothing was committed.
    public Task<IncidentView?> FindRecoveryReplayAsync(CurrentSession actor,Guid org,
        Guid id,IncidentRecoveryInput input,Guid operationKey,CancellationToken ct)
    {
        var hash=RecoveryDigest(id,input.ExpectedVersion,
            IncidentPolicy.Reason(input.RootCauseCode ?? UnknownRootCause));
        return Scoped(actor,org,OrganizationPermission.ManageIncidentLifecycle,
            async(conn,tx,role,token)=>
            {
                await using var command=Command(conn,tx,"""
                    SELECT incident_id FROM it_incident_operation_ids
                    WHERE organization_id=@org AND actor_user_id=@actor AND operation_key=@key
                      AND operation_kind='Recovery' AND payload_digest=@hash
                    """,("org",org),("actor",actor.UserId),("key",operationKey),("hash",hash));
                return await command.ExecuteScalarAsync(token) is Guid existing
                    ? await Read(conn,tx,org,existing,false,token) : null;
            },ct);
    }

    public Task<IncidentChangeResult> CaptureSafeSnapshotAsync(CurrentSession actor,Guid org,
        Guid id,IncidentSnapshotInput input,Guid operationKey,
        string trustedStatus,DateTimeOffset observed,CancellationToken ct)
    {
        if(input.ExpectedVersion<1 || trustedStatus is not ("healthy" or "degraded" or "unknown") ||
            observed>DateTimeOffset.UtcNow.AddSeconds(30))
            throw Invalid();
        // Only the caller's command identifies a retry. The observation is sampled by the server and
        // may differ between the first attempt and a retry after a lost response.
        var hash=Digest($"{id:D}|{input.ExpectedVersion}");
        return Scoped(actor,org,OrganizationPermission.AttachIncidentEvidence,
            async(conn,tx,role,token)=>
            {
                var existing=await Reserve(conn,tx,actor,org,operationKey,"M17Snapshot",hash,token);
                if(existing.HasValue)
                    return new IncidentChangeResult(await Read(conn,tx,org,existing.Value,false,token),true);
                var current=await Read(conn,tx,org,id,true,token);
                if(current.Version!=input.ExpectedVersion||
                    current.ServiceCode is not ("api" or "database"))throw Conflict();
                var evidenceId=Guid.NewGuid();
                await using(var insert=Command(conn,tx,"""
                    INSERT INTO it_incident_evidence(id,organization_id,incident_id,kind,
                        service_code,observation_code,source_status,observed_at_utc,
                        correlation_digest,actor_user_id)
                    VALUES(@eid,@org,@id,'M17Snapshot',@service,
                        'database_readiness',@status,@at,@digest,@actor)
                    """,("eid",evidenceId),("org",org),("id",id),("service",current.ServiceCode),
                    ("status",trustedStatus),("at",Micro(observed)),
                    ("digest",EvidenceDigest(id,current.ServiceCode,trustedStatus,observed)),
                    ("actor",actor.UserId)))
                    if(await insert.ExecuteNonQueryAsync(token)!=1)throw Conflict();
                var version=current.Version+1;
                await using(var update=Command(conn,tx,"""
                    UPDATE it_incidents SET version=@new,updated_at_utc=now()
                    WHERE organization_id=@org AND id=@id AND version=@old
                    """,("new",version),("org",org),("id",id),("old",current.Version)))
                    if(await update.ExecuteNonQueryAsync(token)!=1)throw Conflict();
                await Event(conn,tx,org,id,actor.UserId,version,"M17SnapshotAdded",
                    current.State,current.State,"safe_service_snapshot",token,evidenceId);
                await FinalizeOperation(conn,tx,actor,org,operationKey,id,version,token);
                return new IncidentChangeResult(await Read(conn,tx,org,id,false,token),false);
            },ct);
    }
}

using HarborOps.Domain.Incidents;
using HarborOps.Domain.Organizations;
using HarborOps.Infrastructure.Identity;
using Npgsql;

namespace HarborOps.Infrastructure.Incidents;

public sealed record IncidentEventView(Guid Id, long Sequence, string Kind, string? FromState,
    string? ToState, string ReasonCode, Guid ActorUserId, DateTimeOffset OccurredAtUtc, Guid? RelatedId,
    string? PriorValue, string? NewValue);
public sealed record IncidentNoteView(Guid Id, string Body, Guid ActorUserId, DateTimeOffset OccurredAtUtc);
public sealed record IncidentActionView(Guid Id, string Title, string State, Guid OwnerUserId, long Version);
public sealed record IncidentEvidenceView(Guid Id, string Kind, string ObservationCode,
    string SourceStatus, DateTimeOffset ObservedAtUtc, DateTimeOffset CapturedAtUtc,
    string? CorrelationDigest);
public sealed record IncidentHistory(IncidentView Incident, IReadOnlyList<IncidentEventView> Events,
    IReadOnlyList<IncidentNoteView> Notes, IReadOnlyList<IncidentActionView> Actions,
    IReadOnlyList<IncidentEvidenceView> Evidence, long? NextEventBefore,
    Guid? NextNoteBefore, Guid? NextEvidenceBefore);
public sealed record IncidentActionCreate(long ExpectedVersion, string Title, Guid OwnerUserId);
public sealed record IncidentActionUpdate(long ExpectedVersion, Guid ActionId, long ExpectedActionVersion,
    string ToState, string ReasonCode);
// A responder may report a problem they saw. They can never assert health: only a server probe does.
public sealed record IncidentObservation(long ExpectedVersion, string ObservationCode, string? ObservedStatus = null);
public sealed record IncidentReadGrantView(Guid UserId, string Status, DateTimeOffset ExpiresAtUtc, long Version);
public sealed record IncidentReadGrantListItem(Guid UserId, string Status, DateTimeOffset ExpiresAtUtc,
    long Version, bool Effective);

public sealed partial class IncidentStore
{
    // Permission and session check only, with the same transaction-time revalidation as a write.
    public Task<OrganizationRole> AuthorizeAsync(CurrentSession actor, Guid org,
        OrganizationPermission permission, CancellationToken ct) =>
        Scoped(actor, org, permission, (conn, tx, role, token) => Task.FromResult(role), ct);

    // The newest records come first: each list returns at most 100 entries in chronological
    // order, with a cursor for the entries older than the first one returned.
    public Task<IncidentHistory> HistoryAsync(CurrentSession actor,Guid org,Guid id,CancellationToken ct,
        long? beforeSequence=null,Guid? notesBefore=null,Guid? evidenceBefore=null) =>
        Scoped(actor,org,OrganizationPermission.ViewIncidentDetail,
            async(conn,tx,role,token)=>
            {
                if(beforeSequence<1)throw Invalid();
                var incident=await Read(conn,tx,org,id,false,token);
                var auditor=role==OrganizationRole.Auditor;
                var events=new List<IncidentEventView>();
                await using(var cmd=Command(conn,tx,"""
                    SELECT id,sequence,kind,from_state,to_state,reason_code,
                        actor_user_id,occurred_at_utc,related_id,prior_value,new_value
                    FROM it_incident_events
                    WHERE organization_id=@org AND incident_id=@id AND sequence<@before
                    ORDER BY sequence DESC LIMIT 101
                    """,("org",org),("id",id),("before",beforeSequence??long.MaxValue)))
                await using(var reader=await cmd.ExecuteReaderAsync(token))
                    while(await reader.ReadAsync(token))
                    {
                        var kind=reader.GetString(2);
                        // Responder identities are technical detail an Auditor does not receive.
                        var hidden=auditor && kind=="Assigned";
                        events.Add(new(reader.GetGuid(0),reader.GetInt64(1),kind,
                            reader.IsDBNull(3)?null:reader.GetString(3),
                            reader.IsDBNull(4)?null:reader.GetString(4),
                            reader.GetString(5),auditor ? Guid.Empty : reader.GetGuid(6),
                            reader.GetFieldValue<DateTimeOffset>(7),
                            reader.IsDBNull(8)?null:reader.GetGuid(8),
                            hidden||reader.IsDBNull(9)?null:reader.GetString(9),
                            hidden||reader.IsDBNull(10)?null:reader.GetString(10)));
                    }
                var olderEvents=events.Count>100;
                if(olderEvents)events.RemoveAt(events.Count-1);
                events.Reverse();
                var notes=new List<IncidentNoteView>();
                if(!auditor)
                {
                    await using var cmd=Command(conn,tx,"""
                        SELECT id,body,actor_user_id,occurred_at_utc FROM it_incident_notes
                        WHERE organization_id=@org AND incident_id=@id
                          AND (@cursor::uuid IS NULL OR (occurred_at_utc,id) <
                              (SELECT c.occurred_at_utc,c.id FROM it_incident_notes c
                               WHERE c.organization_id=@org AND c.incident_id=@id AND c.id=@cursor::uuid))
                        ORDER BY occurred_at_utc DESC,id DESC LIMIT 101
                        """,("org",org),("id",id),("cursor",notesBefore));
                    await using var reader=await cmd.ExecuteReaderAsync(token);
                    while(await reader.ReadAsync(token))
                        notes.Add(new(reader.GetGuid(0),reader.GetString(1),reader.GetGuid(2),
                            reader.GetFieldValue<DateTimeOffset>(3)));
                }
                var olderNotes=notes.Count>100;
                if(olderNotes)notes.RemoveAt(notes.Count-1);
                notes.Reverse();
                var actions=new List<IncidentActionView>();
                await using(var cmd=Command(conn,tx,"""
                    SELECT id,title,state,owner_user_id,version FROM (
                        SELECT id,title,state,owner_user_id,version,created_at_utc
                        FROM it_incident_actions
                        WHERE organization_id=@org AND incident_id=@id
                        ORDER BY (state IN('Verified','Cancelled')),created_at_utc DESC,id DESC
                        LIMIT 100) shown
                    ORDER BY created_at_utc,id
                    """,("org",org),("id",id)))
                await using(var reader=await cmd.ExecuteReaderAsync(token))
                    while(await reader.ReadAsync(token))
                        actions.Add(new(reader.GetGuid(0),reader.GetString(1),reader.GetString(2),
                            reader.GetGuid(3),reader.GetInt64(4)));
                var evidence=new List<IncidentEvidenceView>();
                await using(var cmd=Command(conn,tx,"""
                    SELECT id,kind,observation_code,source_status,observed_at_utc,captured_at_utc,correlation_digest
                    FROM it_incident_evidence
                    WHERE organization_id=@org AND incident_id=@id
                      AND (@cursor::uuid IS NULL OR (captured_at_utc,id) <
                          (SELECT c.captured_at_utc,c.id FROM it_incident_evidence c
                           WHERE c.organization_id=@org AND c.incident_id=@id AND c.id=@cursor::uuid))
                    ORDER BY captured_at_utc DESC,id DESC LIMIT 101
                    """,("org",org),("id",id),("cursor",evidenceBefore)))
                await using(var reader=await cmd.ExecuteReaderAsync(token))
                    while(await reader.ReadAsync(token))
                        evidence.Add(new(reader.GetGuid(0),reader.GetString(1),reader.GetString(2),
                            reader.GetString(3),reader.GetFieldValue<DateTimeOffset>(4),
                            reader.GetFieldValue<DateTimeOffset>(5),
                            reader.IsDBNull(6)?null:reader.GetString(6)));
                var olderEvidence=evidence.Count>100;
                if(olderEvidence)evidence.RemoveAt(evidence.Count-1);
                evidence.Reverse();
                return new IncidentHistory(Redact(role,incident),
                    events,notes,auditor ? [] : actions,evidence,
                    olderEvents ? events[0].Sequence : null,
                    olderNotes ? notes[0].Id : null,
                    olderEvidence ? evidence[0].Id : null);
            },ct);

    public Task<IncidentChangeResult> AddActionAsync(CurrentSession actor,Guid org,Guid id,
        IncidentActionCreate input,Guid operationKey,CancellationToken ct)
    {
        if(input.ExpectedVersion<1||input.OwnerUserId==Guid.Empty)throw Invalid();
        var title=IncidentPolicy.Title(input.Title);
        var hash=Digest($"{id:D}|{input.ExpectedVersion}|{input.OwnerUserId:D}|{title}");
        return Scoped(actor,org,OrganizationPermission.ManageIncidentActions,
            async(conn,tx,role,token)=>
            {
                var existing=await Reserve(conn,tx,actor,org,operationKey,"ActionCreate",hash,token);
                if(existing.HasValue)
                    return new IncidentChangeResult(await Read(conn,tx,org,existing.Value,false,token),true);
                var current=await Read(conn,tx,org,id,true,token);
                // A closed record takes no new actions. The register is bounded so that the
                // history view can always show all of it.
                if(current.Version!=input.ExpectedVersion||current.State=="Closed")throw Conflict();
                await using(var bound=Command(conn,tx,"""
                    SELECT count(*) FROM it_incident_actions
                    WHERE organization_id=@org AND incident_id=@id
                    """,("org",org),("id",id)))
                    if(Convert.ToInt64(await bound.ExecuteScalarAsync(token))>=100)throw Conflict();
                await using(var check=Command(conn,tx,"""
                    SELECT 1 FROM organization_memberships m JOIN users u ON m.user_id=u.id
                    WHERE m.organization_id=@org AND m.user_id=@owner
                      AND m.status='Active' AND u.status='Active'
                      AND m.role IN ('Support','Administrator')
                    FOR SHARE OF m,u
                    """,("org",org),("owner",input.OwnerUserId)))
                    if(await check.ExecuteScalarAsync(token) is null)throw Deny();
                var actionId=Guid.NewGuid();
                await using(var insert=Command(conn,tx,"""
                    INSERT INTO it_incident_actions(id,organization_id,incident_id,
                        title,owner_user_id) VALUES(@aid,@org,@id,@title,@owner)
                    """,("aid",actionId),("org",org),("id",id),("title",title),
                    ("owner",input.OwnerUserId)))
                    if(await insert.ExecuteNonQueryAsync(token)!=1)throw Conflict();
                var version=current.Version+1;
                await using(var update=Command(conn,tx,"""
                    UPDATE it_incidents SET version=@new,updated_at_utc=now()
                    WHERE organization_id=@org AND id=@id AND version=@old
                    """,("new",version),("org",org),("id",id),("old",current.Version)))
                    if(await update.ExecuteNonQueryAsync(token)!=1)throw Conflict();
                await using(var history=Command(conn,tx,"""
                    INSERT INTO it_incident_action_events
                        (organization_id,incident_id,action_id,action_version,
                        previous_state,new_state,reason_code,actor_user_id)
                    VALUES(@org,@id,@action,1,NULL,'Proposed','action_created',@actor)
                    """,("org",org),("id",id),("action",actionId),("actor",actor.UserId)))
                    if(await history.ExecuteNonQueryAsync(token)!=1)throw Conflict();
                await Event(conn,tx,org,id,actor.UserId,version,"ActionCreated",
                    current.State,current.State,"action_created",token,actionId);
                await FinalizeOperation(conn,tx,actor,org,operationKey,id,version,token);
                return new IncidentChangeResult(await Read(conn,tx,org,id,false,token),false);
            },ct);
    }

    public Task<IncidentChangeResult> UpdateActionAsync(CurrentSession actor,Guid org,Guid id,
        IncidentActionUpdate input,Guid operationKey,CancellationToken ct)
    {
        if(input.ExpectedVersion<1||input.ExpectedActionVersion<1||input.ActionId==Guid.Empty||
            !Enum.TryParse<IncidentActionState>(input.ToState,false,out var target)||
            !Enum.IsDefined(target)||target.ToString()!=input.ToState)throw Invalid();
        var reason=IncidentPolicy.Reason(input.ReasonCode);
        var hash=Digest($"{id:D}|{input.ExpectedVersion}|{input.ActionId:D}|{input.ExpectedActionVersion}|{target}|{reason}");
        return Scoped(actor,org,OrganizationPermission.ManageIncidentActions,
            async(conn,tx,role,token)=>
            {
                var existing=await Reserve(conn,tx,actor,org,operationKey,"ActionChange",hash,token);
                if(existing.HasValue)
                    return new IncidentChangeResult(await Read(conn,tx,org,existing.Value,false,token),true);
                var current=await Read(conn,tx,org,id,true,token);
                if(current.Version!=input.ExpectedVersion)throw Conflict();
                string? oldState;
                await using(var check=Command(conn,tx,"""
                    SELECT state FROM it_incident_actions
                    WHERE organization_id=@org AND incident_id=@id
                      AND id=@aid AND version=@version FOR UPDATE
                    """,("org",org),("id",id),("aid",input.ActionId),
                    ("version",input.ExpectedActionVersion)))
                    oldState=await check.ExecuteScalarAsync(token) as string;
                if(!Enum.TryParse<IncidentActionState>(oldState,false,out var prior)||
                    !IncidentPolicy.CanMoveAction(prior,target))throw Conflict();
                await using(var update=Command(conn,tx,"""
                    UPDATE it_incident_actions SET state=@state,version=version+1,updated_at_utc=now()
                    WHERE organization_id=@org AND incident_id=@id AND id=@aid AND version=@version
                    """,("state",target.ToString()),("org",org),("id",id),("aid",input.ActionId),
                    ("version",input.ExpectedActionVersion)))
                    if(await update.ExecuteNonQueryAsync(token)!=1)throw Conflict();
                var version=current.Version+1;
                await using(var update=Command(conn,tx,"""
                    UPDATE it_incidents SET version=@new,updated_at_utc=now()
                    WHERE organization_id=@org AND id=@id AND version=@old
                    """,("new",version),("org",org),("id",id),("old",current.Version)))
                    if(await update.ExecuteNonQueryAsync(token)!=1)throw Conflict();
                await using(var actionEvent=Command(conn,tx,"""
                    INSERT INTO it_incident_action_events
                        (organization_id,incident_id,action_id,action_version,
                        previous_state,new_state,reason_code,actor_user_id)
                    VALUES(@org,@id,@action,@version,@previous,@next,@reason,@actor)
                    """,("org",org),("id",id),("action",input.ActionId),
                    ("version",input.ExpectedActionVersion+1),
                    ("previous",oldState),("next",target.ToString()),
                    ("reason",reason),("actor",actor.UserId)))
                    if(await actionEvent.ExecuteNonQueryAsync(token)!=1)throw Conflict();
                await Event(conn,tx,org,id,actor.UserId,version,"ActionChanged",
                    current.State,current.State,reason,token,input.ActionId);
                await FinalizeOperation(conn,tx,actor,org,operationKey,id,version,token);
                return new IncidentChangeResult(await Read(conn,tx,org,id,false,token),false);
            },ct);
    }

    public Task<IncidentChangeResult> AddObservationAsync(CurrentSession actor,Guid org,
        Guid id,IncidentObservation input,Guid operationKey,CancellationToken ct)
    {
        if(input.ExpectedVersion<1)throw Invalid();
        var code=IncidentPolicy.Reason(input.ObservationCode);
        var status=input.ObservedStatus ?? "unknown";
        if(status is not ("unknown" or "degraded" or "unavailable"))throw Invalid();
        var hash=Digest(status=="unknown"
            ? $"{id:D}|{input.ExpectedVersion}|{code}" : $"{id:D}|{input.ExpectedVersion}|{code}|{status}");
        return Scoped(actor,org,OrganizationPermission.AttachIncidentEvidence,
            async(conn,tx,role,token)=>
            {
                var existing=await Reserve(conn,tx,actor,org,operationKey,"ManualEvidence",hash,token);
                if(existing.HasValue)
                    return new IncidentChangeResult(await Read(conn,tx,org,existing.Value,false,token),true);
                var current=await Read(conn,tx,org,id,true,token);
                if(current.Version!=input.ExpectedVersion)throw Conflict();
                var evidenceId=Guid.NewGuid();
                await using(var insert=Command(conn,tx,"""
                    INSERT INTO it_incident_evidence(id,organization_id,incident_id,
                        kind,service_code,observation_code,source_status,observed_at_utc,actor_user_id)
                    VALUES(@eid,@org,@id,'ManualObservation',@service,@code,@status,now(),@actor)
                    """,("eid",evidenceId),("org",org),("id",id),("service",current.ServiceCode),
                    ("code",code),("status",status),("actor",actor.UserId)))
                    if(await insert.ExecuteNonQueryAsync(token)!=1)throw Conflict();
                var version=current.Version+1;
                await using(var update=Command(conn,tx,"""
                    UPDATE it_incidents SET version=@new,updated_at_utc=now()
                    WHERE organization_id=@org AND id=@id AND version=@old
                    """,("new",version),("org",org),("id",id),("old",current.Version)))
                    if(await update.ExecuteNonQueryAsync(token)!=1)throw Conflict();
                await Event(conn,tx,org,id,actor.UserId,version,"EvidenceAttached",
                    current.State,current.State,"manual_observation",token,evidenceId);
                await FinalizeOperation(conn,tx,actor,org,operationKey,id,version,token);
                return new IncidentChangeResult(await Read(conn,tx,org,id,false,token),false);
            },ct);
    }

    public Task<IncidentReadGrantView> GrantReadAsync(CurrentSession actor,Guid org,
        Guid recipient,DateTimeOffset expiresAt,CancellationToken ct)
    {
        if(recipient==Guid.Empty||expiresAt<=DateTimeOffset.UtcNow||
            expiresAt>DateTimeOffset.UtcNow.AddDays(30))throw Invalid();
        return Scoped(actor,org,OrganizationPermission.ManageMemberships,
            async(conn,tx,role,token)=>
            {
                if(role!=OrganizationRole.Administrator)throw Deny();
                await using(var check=Command(conn,tx,"""
                    SELECT 1 FROM organization_memberships m JOIN users u ON u.id=m.user_id
                    WHERE m.organization_id=@org AND m.user_id=@recipient
                      AND m.status='Active' AND m.role='Auditor' AND u.status='Active'
                    FOR SHARE OF m,u
                    """,("org",org),("recipient",recipient)))
                    if(await check.ExecuteScalarAsync(token) is null)throw Deny();
                await using var insert=Command(conn,tx,"""
                    INSERT INTO it_incident_read_grants(organization_id,user_id,granted_by,expires_at_utc)
                    VALUES(@org,@recipient,@actor,@expiry)
                    ON CONFLICT(organization_id,user_id)
                    DO UPDATE SET status='Active',expires_at_utc=excluded.expires_at_utc,
                        granted_by=excluded.granted_by,version=it_incident_read_grants.version+1,
                        revoked_at_utc=NULL
                    RETURNING status,expires_at_utc,version
                    """,("org",org),("recipient",recipient),("actor",actor.UserId),("expiry",expiresAt.ToUniversalTime()));
                await using var reader=await insert.ExecuteReaderAsync(token);
                if(!await reader.ReadAsync(token))throw Conflict();
                return new IncidentReadGrantView(recipient,reader.GetString(0),
                    reader.GetFieldValue<DateTimeOffset>(1),reader.GetInt64(2));
            },ct);
    }

    // Administrators see which Auditors currently hold or recently held incident read access.
    public Task<List<IncidentReadGrantListItem>> ListReadGrantsAsync(CurrentSession actor,Guid org,
        CancellationToken ct) =>
        Scoped(actor,org,OrganizationPermission.ManageMemberships,
            async(conn,tx,role,token)=>
            {
                if(role!=OrganizationRole.Administrator)throw Deny();
                var result=new List<IncidentReadGrantListItem>();
                await using var command=Command(conn,tx,"""
                    SELECT user_id,status,expires_at_utc,version,
                        (status='Active' AND expires_at_utc>now())
                    FROM it_incident_read_grants WHERE organization_id=@org
                    ORDER BY created_at_utc DESC,user_id LIMIT 100
                    """,("org",org));
                await using var reader=await command.ExecuteReaderAsync(token);
                while(await reader.ReadAsync(token))
                    result.Add(new(reader.GetGuid(0),reader.GetString(1),
                        reader.GetFieldValue<DateTimeOffset>(2),reader.GetInt64(3),reader.GetBoolean(4)));
                return result;
            },ct);

    public Task<IncidentReadGrantView> RevokeReadAsync(CurrentSession actor,Guid org,
        Guid recipient,long expectedVersion,CancellationToken ct)
    {
        if(recipient==Guid.Empty||expectedVersion<1)throw Invalid();
        return Scoped(actor,org,OrganizationPermission.ManageMemberships,
            async(conn,tx,role,token)=>
            {
                if(role!=OrganizationRole.Administrator)throw Deny();
                await using var update=Command(conn,tx,"""
                    UPDATE it_incident_read_grants
                    SET status='Revoked',revoked_at_utc=now(),version=version+1
                    WHERE organization_id=@org AND user_id=@recipient
                      AND status='Active' AND version=@expected
                    RETURNING status,expires_at_utc,version
                    """,("org",org),("recipient",recipient),("expected",expectedVersion));
                await using var reader=await update.ExecuteReaderAsync(token);
                if(!await reader.ReadAsync(token))throw Conflict();
                return new IncidentReadGrantView(recipient,reader.GetString(0),
                    reader.GetFieldValue<DateTimeOffset>(1),reader.GetInt64(2));
            },ct);
    }
}

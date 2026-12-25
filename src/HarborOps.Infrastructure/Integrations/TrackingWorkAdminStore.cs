using System.Data;
using System.Data.Common;
using HarborOps.Domain.Tracking;
using HarborOps.Infrastructure.Organizations;
using HarborOps.Infrastructure.Persistence;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Storage;
using Microsoft.Extensions.Configuration;

namespace HarborOps.Infrastructure.Integrations;

public sealed record TrackingWorkQueueEntry(Guid ReceiptId, Guid SourceId, string State,
    int AttemptCount, int RedriveGeneration, DateTimeOffset AvailableAtUtc,
    DateTimeOffset UpdatedAtUtc, string? LastErrorCode, string? EventFamily);

public sealed record TrackingBacklog(int Unresolved, int NeedsReconciliation, int Limit);

public enum TrackingRedriveOutcome { Redriven, NotFound, AccessDenied, InvalidState, GenerationLimit, CapacityExceeded }

/// <summary>One parked item as the operator saw it. The generation makes a late retry harmless.</summary>
public sealed record TrackingClosureItem(Guid ReceiptId, int RedriveGeneration);

public enum TrackingClosureOutcome { Closed, NotFound, AccessDenied, StateConflict }

public sealed record TrackingClosureResult(TrackingClosureOutcome Outcome,
    int Closed = 0, int AlreadyClosed = 0);

public sealed class TrackingWorkAdminStore(HarborOpsDbContext db, IConfiguration config)
{
    public async Task<List<TrackingWorkQueueEntry>> ListAsync(
        OrganizationScope scope, Guid? after, int limit, CancellationToken ct, string? state = null)
    {
        if (limit is < 1 or > 100) throw new ArgumentOutOfRangeException(nameof(limit));
        if (state is not null && !TrackingWorkPolicy.IsState(state))
            throw new ArgumentOutOfRangeException(nameof(state));
        // Use PostgreSQL UUID ordering with parameters. Guid.CompareTo in LINQ is not
        // consistently translated by relational providers.
        IQueryable<TrackingInboxWorkItem> scoped = after.HasValue
            ? db.TrackingInboxWorkItems.FromSqlInterpolated($"""
                SELECT * FROM tracking_inbox_work_items
                WHERE organization_id={scope.OrganizationId} AND receipt_id>{after.Value}
                """)
            : db.TrackingInboxWorkItems.Where(x => x.OrganizationId == scope.OrganizationId);
        var query = scoped.AsNoTracking().Where(x =>
            x.OrganizationId == scope.OrganizationId &&
            db.OrganizationMemberships.Any(m => m.OrganizationId == scope.OrganizationId &&
                m.UserId == scope.UserId && m.Status == "Active" &&
                (m.Role == "Manager" || m.Role == "Analyst" || m.Role == "Auditor")) &&
            db.Organizations.Any(o => o.Id == scope.OrganizationId && o.Status == "Active"));
        if (state is not null) query = query.Where(x => x.State == state);
        return await query.OrderBy(x => x.ReceiptId).Take(limit)
            .Select(x => new TrackingWorkQueueEntry(x.ReceiptId, x.SourceId, x.State,
                x.AttemptCount, x.RedriveGeneration, x.AvailableAtUtc, x.UpdatedAtUtc,
                x.LastErrorCode, db.TrackingAcceptedEvents.Where(e => e.ReceiptId == x.ReceiptId &&
                    e.OrganizationId == x.OrganizationId).Select(e => e.EventFamily).FirstOrDefault()))
            .ToListAsync(ct);
    }

    public async Task<TrackingWorkQueueEntry?> GetAsync(OrganizationScope scope,
        Guid receiptId, CancellationToken ct)
    {
        return await db.TrackingInboxWorkItems.AsNoTracking()
            .Where(x => x.OrganizationId == scope.OrganizationId && x.ReceiptId == receiptId &&
                db.OrganizationMemberships.Any(m => m.OrganizationId == scope.OrganizationId &&
                    m.UserId == scope.UserId && m.Status == "Active" &&
                    (m.Role == "Manager" || m.Role == "Analyst" || m.Role == "Auditor")) &&
                db.Organizations.Any(o => o.Id == scope.OrganizationId && o.Status == "Active"))
            .Select(x => new TrackingWorkQueueEntry(x.ReceiptId, x.SourceId, x.State,
                x.AttemptCount, x.RedriveGeneration, x.AvailableAtUtc, x.UpdatedAtUtc,
                x.LastErrorCode, db.TrackingAcceptedEvents.Where(e => e.ReceiptId == x.ReceiptId &&
                    e.OrganizationId == x.OrganizationId).Select(e => e.EventFamily).FirstOrDefault()))
            .SingleOrDefaultAsync(ct);
    }

    /// <summary>Counts exactly the states that intake admission counts, against the same limit.</summary>
    public async Task<TrackingBacklog> BacklogAsync(OrganizationScope scope, CancellationToken ct)
    {
        var counts = await db.TrackingInboxWorkItems.AsNoTracking()
            .Where(x => x.OrganizationId == scope.OrganizationId &&
                (x.State == "Pending" || x.State == "Leased" || x.State == "RetryWaiting" ||
                 x.State == "NeedsReconciliation"))
            .GroupBy(x => x.State).Select(g => new { State = g.Key, Count = g.Count() })
            .ToListAsync(ct);
        return new TrackingBacklog(counts.Sum(x => x.Count),
            counts.Where(x => x.State == "NeedsReconciliation").Sum(x => x.Count),
            TrackingInboxStore.ReadPendingLimit(config));
    }

    private static DbCommand Command(DbConnection connection, DbTransaction tx, string sql,
        params (string Name, object Value)[] values)
    {
        var command = connection.CreateCommand();
        command.Transaction = tx;
        command.CommandText = sql;
        command.CommandTimeout = 30;
        foreach (var (name, value) in values)
        {
            var parameter = command.CreateParameter();
            parameter.ParameterName = name;
            parameter.Value = value;
            command.Parameters.Add(parameter);
        }
        return command;
    }

    /// <summary>
    /// Takes the organization lock first, then confirms the live session and Manager grant.
    /// </summary>
    private static async Task<bool> LockAndAuthorizeManagerAsync(DbConnection connection, DbTransaction tx,
        Guid organizationId, Guid userId, Guid sessionId, CancellationToken ct)
    {
        await using (var cmd = Command(connection, tx,
            "SELECT status FROM organizations WHERE id=@organization FOR UPDATE",
            ("organization", organizationId)))
        {
            if (await cmd.ExecuteScalarAsync(ct) is not string state || state != "Active")
                return false;
        }

        // Revalidate the live session and the Manager grant after the organization lock.
        await using var authorize = Command(connection, tx, """
            SELECT 1 FROM auth_sessions s
            JOIN users u ON u.id=s.user_id
            JOIN organization_memberships m
              ON m.organization_id=s.selected_organization_id AND m.user_id=s.user_id
            WHERE s.id=@session AND s.user_id=@actor AND s.revoked_at_utc IS NULL
              AND s.selected_organization_id=@organization
              AND s.idle_expires_at_utc>clock_timestamp()
              AND s.absolute_expires_at_utc>clock_timestamp()
              AND s.security_version=u.security_version
              AND u.status='Active' AND m.status='Active' AND m.role='Manager'
            FOR SHARE OF s,m,u
            """, ("session", sessionId), ("actor", userId), ("organization", organizationId));
        return await authorize.ExecuteScalarAsync(ct) is not null;
    }

    /// <summary>
    /// Closes parked NeedsReconciliation work that no approved mapping can resolve. The item moves to
    /// DeadLetter, which releases backlog capacity, and one immutable record names the Manager and the
    /// reason. The receipt and accepted event are untouched and the item can still be redriven.
    /// The batch is atomic. Items already closed at the stated generation count as done, so a retry
    /// after a lost response adds nothing.
    /// </summary>
    public async Task<TrackingClosureResult> CloseReconciliationAsync(Guid organizationId,
        Guid userId, Guid sessionId, IReadOnlyCollection<TrackingClosureItem> items, string reason,
        CancellationToken ct)
    {
        if (reason.Length is < 8 or > 240 || !TrackingWorkPolicy.SafeReason(reason))
            throw new ArgumentException("Invalid closure reason");
        if (items.Count is < 1 or > TrackingWorkPolicy.MaxClosureBatch ||
            items.Any(x => x.ReceiptId == Guid.Empty ||
                x.RedriveGeneration is < 0 or > TrackingWorkPolicy.DefaultMaxRedrives) ||
            items.DistinctBy(x => x.ReceiptId).Count() != items.Count)
            throw new ArgumentException("Invalid closure batch");
        await using var transaction = await db.Database.BeginTransactionAsync(IsolationLevel.ReadCommitted, ct);
        var connection = db.Database.GetDbConnection();
        var tx = transaction.GetDbTransaction();
        if (!await LockAndAuthorizeManagerAsync(connection, tx, organizationId, userId, sessionId, ct))
            return new(TrackingClosureOutcome.AccessDenied);

        var expected = items.ToDictionary(x => x.ReceiptId, x => x.RedriveGeneration);
        var open = new List<Guid>();
        var found = 0;
        var conflict = false;
        await using (var find = Command(connection, tx, """
            SELECT receipt_id,state,redrive_generation,last_error_code
            FROM tracking_inbox_work_items
            WHERE organization_id=@organization AND receipt_id=ANY(@receipts)
            ORDER BY receipt_id FOR UPDATE
            """, ("organization", organizationId), ("receipts", expected.Keys.ToArray())))
        await using (var reader = await find.ExecuteReaderAsync(ct))
        {
            while (await reader.ReadAsync(ct))
            {
                found++;
                var receipt = reader.GetGuid(0);
                var state = reader.GetString(1);
                var code = reader.IsDBNull(3) ? null : reader.GetString(3);
                if (reader.GetInt32(2) != expected[receipt]) conflict = true;
                else if (state == "NeedsReconciliation") open.Add(receipt);
                else if (state != "DeadLetter" || code != TrackingWorkPolicy.ReconciliationClosedCode)
                    conflict = true;
            }
        }
        if (found != expected.Count) return new(TrackingClosureOutcome.NotFound);
        if (conflict) return new(TrackingClosureOutcome.StateConflict);

        if (open.Count > 0)
        {
            var receipts = open.ToArray();
            await using (var update = Command(connection, tx, """
                UPDATE tracking_inbox_work_items
                SET state='DeadLetter',last_error_code=@code,
                    completed_at_utc=clock_timestamp(),updated_at_utc=clock_timestamp()
                WHERE organization_id=@organization AND receipt_id=ANY(@receipts)
                  AND state='NeedsReconciliation'
                """, ("organization", organizationId), ("receipts", receipts),
                ("code", TrackingWorkPolicy.ReconciliationClosedCode)))
            {
                if (await update.ExecuteNonQueryAsync(ct) != receipts.Length)
                    throw new InvalidOperationException("Reconciliation state changed unexpectedly");
            }
            await using var evidence = Command(connection, tx, """
                INSERT INTO tracking_work_attempt_events
                    (id,receipt_id,organization_id,source_id,generation,attempt_count,
                     lease_epoch,event_kind,reason_code,actor_user_id,redrive_reason,occurred_at_utc)
                SELECT gen_random_uuid(),receipt_id,organization_id,source_id,redrive_generation,
                       attempt_count,lease_epoch,'ReconciliationClosed',@code,@actor,@reason,clock_timestamp()
                FROM tracking_inbox_work_items
                WHERE organization_id=@organization AND receipt_id=ANY(@receipts)
                """, ("organization", organizationId), ("receipts", receipts),
                ("code", TrackingWorkPolicy.ReconciliationClosedCode), ("actor", userId), ("reason", reason));
            if (await evidence.ExecuteNonQueryAsync(ct) != receipts.Length)
                throw new InvalidOperationException("Reconciliation evidence is incomplete");
            await transaction.CommitAsync(ct);
        }
        return new(TrackingClosureOutcome.Closed, open.Count, expected.Count - open.Count);
    }

    public async Task<TrackingRedriveOutcome> RedriveAsync(Guid organizationId,
        Guid userId, Guid sessionId, Guid receiptId, string reason, CancellationToken ct)
    {
        if (reason.Length is < 8 or > 240 || !TrackingWorkPolicy.SafeReason(reason))
            throw new ArgumentException("Invalid redrive reason");
        await using var transaction = await db.Database.BeginTransactionAsync(IsolationLevel.ReadCommitted, ct);
        var connection = db.Database.GetDbConnection();
        var tx = transaction.GetDbTransaction();
        if (!await LockAndAuthorizeManagerAsync(connection, tx, organizationId, userId, sessionId, ct))
            return TrackingRedriveOutcome.AccessDenied;

        Guid source;
        string stateName;
        int generation;
        long epoch;
        await using (var find = Command(connection, tx, """
            SELECT source_id,state,redrive_generation,lease_epoch
            FROM tracking_inbox_work_items
            WHERE organization_id=@organization AND receipt_id=@receipt FOR UPDATE
            """, ("organization", organizationId), ("receipt", receiptId)))
        await using (var reader = await find.ExecuteReaderAsync(ct))
        {
            if (!await reader.ReadAsync(ct)) return TrackingRedriveOutcome.NotFound;
            source = reader.GetGuid(0);
            stateName = reader.GetString(1);
            generation = reader.GetInt32(2);
            epoch = reader.GetInt64(3);
        }
        if (stateName is not ("NeedsReconciliation" or "DeadLetter"))
            return TrackingRedriveOutcome.InvalidState;
        if (generation >= TrackingWorkPolicy.DefaultMaxRedrives)
            return TrackingRedriveOutcome.GenerationLimit;

        if (stateName == "DeadLetter")
        {
            await using var quota = Command(connection, tx, """
                SELECT count(*) FROM tracking_inbox_work_items
                WHERE organization_id=@organization
                  AND state IN ('Pending','Leased','RetryWaiting','NeedsReconciliation')
                """, ("organization", organizationId));
            var unresolved = Convert.ToInt64(await quota.ExecuteScalarAsync(ct));
            if (unresolved >= TrackingInboxStore.ReadPendingLimit(config))
                return TrackingRedriveOutcome.CapacityExceeded;
        }

        await using (var update = Command(connection, tx, """
            UPDATE tracking_inbox_work_items
            SET state='Pending',attempt_count=0,redrive_generation=redrive_generation+1,
                lease_epoch=lease_epoch+1,lease_token=NULL,lease_expires_at_utc=NULL,
                available_at_utc=clock_timestamp(),last_error_code=NULL,
                completed_at_utc=NULL,resolution_kind=NULL,updated_at_utc=clock_timestamp()
            WHERE organization_id=@organization AND receipt_id=@receipt
            """, ("organization", organizationId), ("receipt", receiptId)))
        {
            if (await update.ExecuteNonQueryAsync(ct) != 1)
                throw new InvalidOperationException("Redrive state changed unexpectedly");
        }

        await using (var audit = Command(connection, tx, """
            INSERT INTO tracking_work_attempt_events
                (id,receipt_id,organization_id,source_id,generation,attempt_count,
                 lease_epoch,event_kind,reason_code,actor_user_id,redrive_reason,occurred_at_utc)
            VALUES (@id,@receipt,@organization,@source,@generation,0,@epoch,
                    'Redriven','manual_redrive',@actor,@reason,clock_timestamp())
            """, ("id", Guid.NewGuid()), ("receipt", receiptId),
            ("organization", organizationId), ("source", source),
            ("generation", generation + 1), ("epoch", epoch + 1),
            ("actor", userId), ("reason", reason)))
            await audit.ExecuteNonQueryAsync(ct);
        await transaction.CommitAsync(ct);
        return TrackingRedriveOutcome.Redriven;
    }
}

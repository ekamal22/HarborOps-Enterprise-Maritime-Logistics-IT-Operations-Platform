-- An operator closes the parked receipt. The deferred constraint requires the
-- attributed evidence in the same transaction as the state change.
BEGIN;
UPDATE tracking_inbox_work_items SET state='DeadLetter',last_error_code='reconciliation_closed',
       completed_at_utc=clock_timestamp(),updated_at_utc=clock_timestamp()
 WHERE receipt_id='00000000-0000-4000-8000-0000000000a5';
INSERT INTO tracking_work_attempt_events (id,receipt_id,organization_id,source_id,generation,attempt_count,lease_epoch,event_kind,reason_code,actor_user_id,redrive_reason,occurred_at_utc)
SELECT '00000000-0000-4000-8000-0000000000c3',receipt_id,organization_id,source_id,redrive_generation,attempt_count,lease_epoch,'ReconciliationClosed','reconciliation_closed',
       '00000000-0000-4000-8000-000000000011','Synthetic closure for rehearsal','2026-12-25T12:00:00Z'
  FROM tracking_inbox_work_items WHERE receipt_id='00000000-0000-4000-8000-0000000000a5';
COMMIT;

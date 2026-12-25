BEGIN;
CREATE FUNCTION pg_temp.lease(n int, ttl interval) RETURNS void LANGUAGE sql AS $f$
  UPDATE tracking_inbox_work_items SET state='Leased',attempt_count=attempt_count+1,lease_epoch=lease_epoch+1,
         lease_token=gen_random_uuid(),lease_expires_at_utc=clock_timestamp()+ttl,updated_at_utc=clock_timestamp()
   WHERE receipt_id=('00000000-0000-4000-8000-0000000000a' || n)::uuid
$f$;
CREATE FUNCTION pg_temp.finish(n int, next_state text, error text) RETURNS void LANGUAGE sql AS $f$
  UPDATE tracking_inbox_work_items SET state=next_state,lease_token=NULL,lease_expires_at_utc=NULL,
         last_error_code=error,updated_at_utc=clock_timestamp(),
         completed_at_utc=CASE WHEN next_state='Processed' THEN clock_timestamp() END,
         resolution_kind=CASE WHEN next_state='Processed' THEN 'ReferenceResolved' END
   WHERE receipt_id=('00000000-0000-4000-8000-0000000000a' || n)::uuid
$f$;
SELECT pg_temp.lease(n,interval '5 minutes') FROM unnest(ARRAY[1,2,3,5,6,9]) n;
INSERT INTO tracking_processing_effects (receipt_id,organization_id,source_id,resolution_kind,resolution_policy,container_id,shipment_id)
SELECT ('00000000-0000-4000-8000-0000000000a' || n)::uuid,'00000000-0000-4000-8000-000000000041','00000000-0000-4000-8000-000000000091','ReferenceResolved','m9-reference-v1','00000000-0000-4000-8000-000000000062','00000000-0000-4000-8000-000000000071' FROM generate_series(1,3) n;
SELECT pg_temp.finish(n,'Processed',NULL) FROM generate_series(1,3) n;
SELECT pg_temp.finish(5,'NeedsReconciliation','reference_unresolved');
SELECT pg_temp.finish(6,'DeadLetter','invalid_payload');
SELECT pg_temp.finish(9,'RetryWaiting','dependency_unavailable');
INSERT INTO tracking_work_attempt_events (id,receipt_id,organization_id,source_id,generation,attempt_count,lease_epoch,event_kind,reason_code,actor_user_id,redrive_reason)
VALUES ('00000000-0000-4000-8000-0000000000c2','00000000-0000-4000-8000-0000000000a6','00000000-0000-4000-8000-000000000041','00000000-0000-4000-8000-000000000091',1,0,2,'Redriven','manual_redrive','00000000-0000-4000-8000-000000000011','Synthetic redrive for rehearsal');
UPDATE tracking_inbox_work_items SET state='Pending',redrive_generation=1,attempt_count=0,lease_epoch=2,last_error_code=NULL,updated_at_utc=clock_timestamp()
 WHERE receipt_id='00000000-0000-4000-8000-0000000000a6';
SELECT pg_temp.lease(7,interval '1 second');
COMMIT;

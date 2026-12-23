BEGIN;
UPDATE tracking_inbox_work_items SET state='Leased',attempt_count=1,lease_epoch=1,lease_token=gen_random_uuid(),
       lease_expires_at_utc=clock_timestamp()+interval '5 minutes',updated_at_utc=clock_timestamp() WHERE receipt_id='00000000-0000-4000-8000-0000000000a4';
INSERT INTO tracking_processing_effects (receipt_id,organization_id,source_id,resolution_kind,resolution_policy,container_id,shipment_id)
VALUES ('00000000-0000-4000-8000-0000000000a4','00000000-0000-4000-8000-000000000041','00000000-0000-4000-8000-000000000091','ReferenceResolved','m9-reference-v1','00000000-0000-4000-8000-000000000062','00000000-0000-4000-8000-000000000071');
UPDATE tracking_inbox_work_items SET state='Processed',lease_token=NULL,lease_expires_at_utc=NULL,updated_at_utc=clock_timestamp(),
       completed_at_utc=clock_timestamp(),resolution_kind='ReferenceResolved' WHERE receipt_id='00000000-0000-4000-8000-0000000000a4';
INSERT INTO shipment_tracking_corrections (id,organization_id,shipment_id,target_receipt_id,replacement_receipt_id,generation,actor_user_id,reason,correlation_id,correction_digest)
VALUES ('00000000-0000-4000-8000-0000000000d1','00000000-0000-4000-8000-000000000041','00000000-0000-4000-8000-000000000071','00000000-0000-4000-8000-0000000000a2','00000000-0000-4000-8000-0000000000a3',1,'00000000-0000-4000-8000-000000000011','Synthetic correction for rehearsal','m19-seed-corr',repeat('a',64));
INSERT INTO shipment_tracking_projections (shipment_id,organization_id,observed_state,input_revision,correction_generation,event_count,container_count,input_digest,policy_version)
SELECT shipment_id,organization_id,'EquipmentIn',input_revision,1,event_count,1,repeat('b',64),'m10-projection-v1'
  FROM shipment_tracking_input_versions;
INSERT INTO shipment_projection_applications (receipt_id,organization_id,shipment_id,policy_version)
SELECT receipt_id,organization_id,shipment_id,'m10-projection-v1' FROM tracking_processing_effects;
INSERT INTO shipment_tracking_operation_replays (organization_id,shipment_id,actor_user_id,idempotency_key,operation_kind,request_digest,response_revision,response_generation)
VALUES ('00000000-0000-4000-8000-000000000041','00000000-0000-4000-8000-000000000071','00000000-0000-4000-8000-000000000011','00000000-0000-4000-8000-0000000000d2','Correction',repeat('c',64),5,1);
COMMIT;

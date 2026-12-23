INSERT INTO shipment_exceptions (id,organization_id,shipment_id,rule_code,occurrence,condition_state,lifecycle_state,severity,confidence,reason_code,source_fingerprint,shipment_version,tracking_input_revision,correction_generation,evidence)
VALUES ('00000000-0000-4000-8000-0000000000e1','00000000-0000-4000-8000-000000000041','00000000-0000-4000-8000-000000000071','EquipmentConflict',1,'Active','Open','High','RecordedEquipment','equipment_conflict',repeat('d',64),3,5,1,'{"synthetic":true}');
INSERT INTO shipment_exception_history (id,organization_id,exception_id,action,new_state,actor_kind,source_fingerprint)
VALUES ('00000000-0000-4000-8000-0000000000e2','00000000-0000-4000-8000-000000000041','00000000-0000-4000-8000-0000000000e1','Opened','Open','System',repeat('d',64));
INSERT INTO shipment_exception_evaluations (organization_id,shipment_id,rule_code,rule_policy_version,condition_state,source_fingerprint,shipment_version,tracking_input_revision,correction_generation)
VALUES ('00000000-0000-4000-8000-000000000041','00000000-0000-4000-8000-000000000071','EquipmentConflict','m11-rules-v1','Active',repeat('d',64),3,5,1);
INSERT INTO shipment_exception_replays (organization_id,exception_id,actor_user_id,idempotency_key,request_digest,response_version,action)
VALUES ('00000000-0000-4000-8000-000000000041','00000000-0000-4000-8000-0000000000e1','00000000-0000-4000-8000-000000000011','00000000-0000-4000-8000-0000000000e3',repeat('e',64),2,'Acknowledge');
INSERT INTO shipment_exception_proof_nonces VALUES ('00000000-0000-4000-8000-0000000000e4','00000000-0000-4000-8000-000000000041','00000000-0000-4000-8000-000000000071','Evaluation','2026-11-07T19:00:00Z');

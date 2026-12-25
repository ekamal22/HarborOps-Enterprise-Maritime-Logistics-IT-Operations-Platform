BEGIN;
-- A session that stays live, so that a signed read scope can be issued after restore.
INSERT INTO auth_sessions (id,user_id,issued_at_utc,last_seen_at_utc,idle_expires_at_utc,absolute_expires_at_utc,security_version,selected_organization_id)
VALUES ('00000000-0000-4000-8000-000000000023','00000000-0000-4000-8000-000000000011','2026-11-18T00:00:00Z','2026-11-18T00:00:00Z','2099-01-01T00:00:00Z','2099-01-02T00:00:00Z',1,'00000000-0000-4000-8000-000000000041');
INSERT INTO it_incidents (id,organization_id,title,service_code,severity,impact_code,detected_at_utc,created_at_utc,updated_at_utc,created_by) VALUES
 ('00000000-0000-4000-8000-000000001801','00000000-0000-4000-8000-000000000041','Synthetic tracking delay','tracking','SEV-2','delayed_updates','2026-11-18T01:00:00Z','2026-11-18T01:05:00Z','2026-11-18T01:05:00Z','00000000-0000-4000-8000-000000000011'),
 ('00000000-0000-4000-8000-000000001802','00000000-0000-4000-8000-000000000041','Synthetic reporting fault','reporting','SEV-3','stale_reports','2026-11-18T02:00:00Z','2026-11-18T02:05:00Z','2026-11-18T02:05:00Z','00000000-0000-4000-8000-000000000011'),
 ('00000000-0000-4000-8000-000000001803','00000000-0000-4000-8000-000000000042','Synthetic second tenant','api','SEV-4','minor','2026-11-18T03:00:00Z','2026-11-18T03:05:00Z','2026-11-18T03:05:00Z','00000000-0000-4000-8000-000000000013');
UPDATE it_incidents SET state='Triage',version=2,assigned_to='00000000-0000-4000-8000-000000000011',updated_at_utc='2026-11-18T01:10:00Z' WHERE id='00000000-0000-4000-8000-000000001801';
UPDATE it_incidents SET state='Investigating',version=3,updated_at_utc='2026-11-18T01:20:00Z' WHERE id='00000000-0000-4000-8000-000000001801';
UPDATE it_incidents SET state='Mitigated',version=4,updated_at_utc='2026-11-18T01:30:00Z' WHERE id='00000000-0000-4000-8000-000000001801';
UPDATE it_incidents SET state='Monitoring',version=5,updated_at_utc='2026-11-18T01:40:00Z' WHERE id='00000000-0000-4000-8000-000000001801';
UPDATE it_incidents SET state='Resolved',version=6,resolved_by='00000000-0000-4000-8000-000000000011',resolved_at_utc='2026-11-18T01:50:00Z',root_cause_code='synthetic_cause',
       recovery_verified=true,integrity_verified=true,actions_dispositioned=true,recovery_verified_at_utc='2026-11-18T01:45:00Z',updated_at_utc='2026-11-18T01:50:00Z' WHERE id='00000000-0000-4000-8000-000000001801';
UPDATE it_incidents SET state='Closed',version=7,closed_by='00000000-0000-4000-8000-000000000013',closed_at_utc='2026-11-18T02:00:00Z',updated_at_utc='2026-11-18T02:00:00Z' WHERE id='00000000-0000-4000-8000-000000001801';
UPDATE it_incidents SET state='Triage',version=2,updated_at_utc='2026-11-18T02:10:00Z' WHERE id='00000000-0000-4000-8000-000000001802';
UPDATE it_incidents SET state='Investigating',version=3,assigned_to='00000000-0000-4000-8000-000000000011',updated_at_utc='2026-11-18T02:20:00Z' WHERE id='00000000-0000-4000-8000-000000001802';
INSERT INTO it_incident_events (id,organization_id,incident_id,sequence,kind,from_state,to_state,reason_code,actor_user_id,occurred_at_utc,incident_version)
SELECT ('00000000-0000-4000-8000-00000000181' || n)::uuid,'00000000-0000-4000-8000-000000000041','00000000-0000-4000-8000-000000001801',n,CASE WHEN n=1 THEN 'Created' ELSE 'Transitioned' END,s[n-1],s[n],'synthetic','00000000-0000-4000-8000-000000000011',
       timestamptz '2026-11-18T01:00:00Z' + n * interval '1 minute',n
  FROM generate_series(1,7) n, (SELECT ARRAY['New','Triage','Investigating','Mitigated','Monitoring','Resolved','Closed'] AS s) a;
INSERT INTO it_incident_events (id,organization_id,incident_id,sequence,kind,to_state,reason_code,actor_user_id,occurred_at_utc,incident_version)
VALUES ('00000000-0000-4000-8000-000000001821','00000000-0000-4000-8000-000000000042','00000000-0000-4000-8000-000000001803',1,'Created','New','synthetic','00000000-0000-4000-8000-000000000013','2026-11-18T03:05:00Z',1);
INSERT INTO it_incident_notes (id,organization_id,incident_id,body,actor_user_id,occurred_at_utc) VALUES
 ('00000000-0000-4000-8000-000000001831','00000000-0000-4000-8000-000000000041','00000000-0000-4000-8000-000000001802','Synthetic investigation note','00000000-0000-4000-8000-000000000011','2026-11-18T02:25:00Z'),
 ('00000000-0000-4000-8000-000000001832','00000000-0000-4000-8000-000000000042','00000000-0000-4000-8000-000000001803','Synthetic second tenant note','00000000-0000-4000-8000-000000000013','2026-11-18T03:10:00Z');
INSERT INTO it_incident_actions (id,organization_id,incident_id,title,owner_user_id,created_at_utc,updated_at_utc)
VALUES ('00000000-0000-4000-8000-000000001841','00000000-0000-4000-8000-000000000041','00000000-0000-4000-8000-000000001802','Synthetic remediation','00000000-0000-4000-8000-000000000011','2026-11-18T02:30:00Z','2026-11-18T02:30:00Z');
UPDATE it_incident_actions SET state='InProgress',version=2,updated_at_utc='2026-11-18T02:40:00Z' WHERE id='00000000-0000-4000-8000-000000001841';
INSERT INTO it_incident_action_events (id,organization_id,incident_id,action_id,action_version,previous_state,new_state,reason_code,actor_user_id,occurred_at_utc) VALUES
 ('00000000-0000-4000-8000-000000001851','00000000-0000-4000-8000-000000000041','00000000-0000-4000-8000-000000001802','00000000-0000-4000-8000-000000001841',1,NULL,'Proposed','synthetic','00000000-0000-4000-8000-000000000011','2026-11-18T02:30:00Z'),
 ('00000000-0000-4000-8000-000000001852','00000000-0000-4000-8000-000000000041','00000000-0000-4000-8000-000000001802','00000000-0000-4000-8000-000000001841',2,'Proposed','InProgress','synthetic','00000000-0000-4000-8000-000000000011','2026-11-18T02:40:00Z');
INSERT INTO it_incident_evidence (id,organization_id,incident_id,kind,service_code,observation_code,source_status,observed_at_utc,captured_at_utc,correlation_digest,actor_user_id) VALUES
 ('00000000-0000-4000-8000-000000001861','00000000-0000-4000-8000-000000000041','00000000-0000-4000-8000-000000001801','RecoveryProbe','tracking','probe_ok','healthy','2026-11-18T01:45:00Z','2026-11-18T01:45:00Z',repeat('2',64),'00000000-0000-4000-8000-000000000011'),
 ('00000000-0000-4000-8000-000000001862','00000000-0000-4000-8000-000000000041','00000000-0000-4000-8000-000000001802','ManualObservation','reporting','seen_stale','degraded','2026-11-18T02:15:00Z','2026-11-18T02:15:00Z',NULL,'00000000-0000-4000-8000-000000000011');
INSERT INTO it_incident_operation_ids (organization_id,actor_user_id,operation_key,operation_kind,payload_digest,incident_id,result_version,created_at_utc)
VALUES ('00000000-0000-4000-8000-000000000041','00000000-0000-4000-8000-000000000011','00000000-0000-4000-8000-000000001871','transition',repeat('3',64),'00000000-0000-4000-8000-000000001801',7,'2026-11-18T02:00:00Z');
INSERT INTO it_incident_read_grants (id,organization_id,user_id,granted_by,status,expires_at_utc,version,created_at_utc,revoked_at_utc) VALUES
 ('00000000-0000-4000-8000-000000001881','00000000-0000-4000-8000-000000000041','00000000-0000-4000-8000-000000000012','00000000-0000-4000-8000-000000000013','Active','2099-01-01T00:00:00Z',1,'2026-11-18T04:00:00Z',NULL),
 ('00000000-0000-4000-8000-000000001882','00000000-0000-4000-8000-000000000042','00000000-0000-4000-8000-000000000012','00000000-0000-4000-8000-000000000013','Revoked','2099-01-01T00:00:00Z',2,'2026-11-18T04:00:00Z','2026-11-18T05:00:00Z');
COMMIT;

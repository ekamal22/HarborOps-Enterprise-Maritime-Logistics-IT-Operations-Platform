-- Business changes made after the audit migration are captured by its triggers.
UPDATE ports SET name='Synthetic Port A renamed',version=2,updated_at_utc='2026-11-02T00:00:00Z' WHERE id='00000000-0000-4000-8000-000000000051';
UPDATE organizations SET display_name='Synthetic Bravo renamed',version=2,updated_at_utc='2026-11-02T00:00:00Z' WHERE id='00000000-0000-4000-8000-000000000042';
INSERT INTO auth_events VALUES ('00000000-0000-4000-8000-000000000033','00000000-0000-4000-8000-000000000011','00000000-0000-4000-8000-000000000021','logout','2026-11-01T09:00:00Z','m19-seed-3','succeeded');

-- Two ports get coordinates, one of them on the accepted limits. The other ports
-- stay unknown, as every existing port does after the upgrade.
UPDATE ports SET latitude=51.922500,longitude=4.479170,version=version+1,updated_at_utc='2026-12-24T12:00:00Z' WHERE id='00000000-0000-4000-8000-000000000051';
UPDATE ports SET latitude=-90.000000,longitude=180.000000,version=version+1,updated_at_utc='2026-12-24T12:00:00Z' WHERE id='00000000-0000-4000-8000-000000000052';

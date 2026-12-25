-- Runs only while PostgreSQL initialises an empty data directory in the M24 verification stack.
-- The dataset loader refuses any database without this marker, so it can never be pointed at an
-- existing volume. It lives in its own schema: no product migration, role or query depends on it.
CREATE SCHEMA m24_fixture;
CREATE TABLE m24_fixture.disposable_marker (
  purpose text PRIMARY KEY CHECK (purpose = 'harborops-m24-disposable'),
  initialised_at_utc timestamptz NOT NULL DEFAULT now()
);
INSERT INTO m24_fixture.disposable_marker (purpose) VALUES ('harborops-m24-disposable');
CREATE TABLE m24_fixture.dataset_loads (
  dataset_version text PRIMARY KEY,
  content_sha256 text NOT NULL,
  state text NOT NULL CHECK (state IN ('Started', 'Complete')),
  started_at_utc timestamptz NOT NULL DEFAULT now(),
  completed_at_utc timestamptz
);

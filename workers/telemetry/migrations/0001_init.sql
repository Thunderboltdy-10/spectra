-- Daily totals per person, feature, function and model (06): raw amounts and
-- the dollars at that day's rates, kept 13 months.
CREATE TABLE usage_daily (
  day TEXT NOT NULL,
  kind TEXT NOT NULL,
  person TEXT NOT NULL,
  school TEXT NOT NULL,
  detail TEXT NOT NULL,
  source TEXT NOT NULL,
  calls REAL NOT NULL DEFAULT 0,
  db_read_bytes REAL NOT NULL DEFAULT 0,
  db_write_bytes REAL NOT NULL DEFAULT 0,
  action_mb_ms REAL NOT NULL DEFAULT 0,
  egress_bytes REAL NOT NULL DEFAULT 0,
  execution_ms REAL NOT NULL DEFAULT 0,
  micros REAL NOT NULL DEFAULT 0,
  input_tokens REAL NOT NULL DEFAULT 0,
  cached_input_tokens REAL NOT NULL DEFAULT 0,
  output_tokens REAL NOT NULL DEFAULT 0,
  reasoning_tokens REAL NOT NULL DEFAULT 0,
  reported_micros REAL NOT NULL DEFAULT 0,
  room_ms REAL NOT NULL DEFAULT 0,
  gateway_bytes REAL NOT NULL DEFAULT 0,
  -- A meter's own amount: bytes, tokens or milliseconds (kind 'meter').
  quantity REAL NOT NULL DEFAULT 0,
  PRIMARY KEY (day, kind, person, school, detail, source)
);
CREATE INDEX usage_daily_day ON usage_daily (day, kind);
CREATE INDEX usage_daily_school ON usage_daily (kind, school, day);

-- Page timings per day, page and device class, kept 13 months.
CREATE TABLE pages_daily (
  day TEXT NOT NULL,
  page TEXT NOT NULL,
  device TEXT NOT NULL,
  views REAL NOT NULL,
  load_p50 REAL NOT NULL,
  load_p95 REAL NOT NULL,
  inp_p50 REAL NOT NULL,
  inp_p95 REAL NOT NULL,
  slow_renders REAL NOT NULL,
  PRIMARY KEY (day, page, device)
);

-- Local development only: wrangler dev has no Analytics Engine. 3 months.
CREATE TABLE page_samples (
  day TEXT NOT NULL,
  page TEXT NOT NULL,
  device TEXT NOT NULL,
  release TEXT NOT NULL,
  load_ms REAL NOT NULL,
  inp_ms REAL NOT NULL,
  slow_renders REAL NOT NULL,
  long_task_ms REAL NOT NULL
);
CREATE INDEX page_samples_day ON page_samples (day);

-- Which days the daily job has written.
CREATE TABLE rollups (day TEXT PRIMARY KEY, finished_at INTEGER NOT NULL, rows INTEGER NOT NULL);

-- What each service billed for a month, entered by the superadmin, for the
-- monthly check. Kept.
CREATE TABLE bills (
  month TEXT NOT NULL,
  service TEXT NOT NULL,
  micros INTEGER NOT NULL,
  entered_at INTEGER NOT NULL,
  PRIMARY KEY (month, service)
);

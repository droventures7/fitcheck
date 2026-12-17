-- Anonymous daily counts for repo scans. No repo names, no IPs, no user data.
-- metric: checks | outcome | cache | framework | verdict | blockers | signal
CREATE TABLE IF NOT EXISTS daily_counts (
  day    TEXT    NOT NULL,  -- YYYY-MM-DD (UTC)
  metric TEXT    NOT NULL,
  value  TEXT    NOT NULL,
  n      INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, metric, value)
);

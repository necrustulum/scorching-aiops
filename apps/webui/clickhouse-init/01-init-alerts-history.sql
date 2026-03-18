CREATE TABLE IF NOT EXISTS otel.alerts_history (
    alert_id String, alert_name String, severity String,
    timestamp DateTime64(3, 'UTC') DEFAULT now64(3),
    labels Map(String, String), namespace String DEFAULT 'default',
    suppressed Bool DEFAULT false
) ENGINE = MergeTree()
PARTITION BY toYYYYMM(timestamp)
ORDER BY (alert_name, timestamp)
TTL toDateTime(timestamp) + INTERVAL 30 DAY
SETTINGS index_granularity = 8192;

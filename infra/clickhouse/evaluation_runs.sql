CREATE TABLE IF NOT EXISTS otel.evaluation_runs
(
    scenario_id String,
    iteration UInt32,
    started_at DateTime('UTC'),
    detected_at DateTime('UTC'),
    remediated_at DateTime('UTC'),
    success UInt8,
    playbook String,
    mode String,
    incident_id String,
    mttr_minutes Float64,
    detection_delay_seconds Float64
)
ENGINE = MergeTree
PARTITION BY toDate(started_at)
ORDER BY (scenario_id, started_at);

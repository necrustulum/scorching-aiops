-- ============================================
-- AIOps ClickHouse Database Initialization  
-- Fixed for ClickHouse 24.1.8
-- Version 5: PRODUCTION-READY + EXACT Backend Column Match
-- ============================================

CREATE DATABASE IF NOT EXISTS otel;

-- ============================================
-- STEP 1: Create ALL base tables with EXACT column names backend expects
-- ============================================

-- 1.1 Incidents Table (WITH confidence & resolved_at for metrics)
CREATE TABLE IF NOT EXISTS otel.incidents (
    incident_id String,
    timestamp DateTime64(3, 'UTC'),
    severity Enum8('low' = 1, 'medium' = 2, 'high' = 3, 'critical' = 4),
    status Enum8('new' = 1, 'investigating' = 2, 'resolved' = 3, 'closed' = 4),
    type String,
    description String,
    affected_service String,
    namespace String DEFAULT 'default',
    tenant_id String DEFAULT 'default',
    root_cause_id Nullable(String),
    mttr_seconds Nullable(UInt32),
    auto_resolved Bool DEFAULT false,
    resolution_method Nullable(String),
    confidence Nullable(Float32) DEFAULT NULL,
    resolved_at Nullable(DateTime64(3, 'UTC')) DEFAULT NULL,
    created_at DateTime64(3, 'UTC') DEFAULT now64(3),
    updated_at DateTime64(3, 'UTC') DEFAULT now64(3)
)
ENGINE = MergeTree()
PARTITION BY toYYYYMM(timestamp)
ORDER BY (tenant_id, timestamp, severity)
TTL toDateTime(timestamp) + INTERVAL 90 DAY
SETTINGS index_granularity = 8192;

-- 1.2 Evaluation Runs Table (EXACT column names from backend code!)
CREATE TABLE IF NOT EXISTS otel.evaluation_runs (
    scenarioid String,
    iteration UInt32,
    startedat DateTime64(3, 'UTC'),
    detectedat Nullable(DateTime64(3, 'UTC')),
    remediatedat Nullable(DateTime64(3, 'UTC')),
    success UInt8,
    playbook String DEFAULT '',
    mode String DEFAULT '',
    incidentid String DEFAULT '',
    mttrminutes Nullable(Float64),
    detectiondelayseconds Nullable(Float64),
    created_at DateTime64(3, 'UTC') DEFAULT now64(3)
)
ENGINE = MergeTree()
PARTITION BY toYYYYMM(startedat)
ORDER BY (scenarioid, iteration, startedat)
TTL toDateTime(startedat) + INTERVAL 180 DAY
SETTINGS index_granularity = 8192;

-- 1.3 Metrics Table
CREATE TABLE IF NOT EXISTS otel.metrics (
    metric_name String,
    timestamp DateTime64(3, 'UTC'),
    value Float64,
    labels Map(String, String),
    resource_type String,
    resource_id String,
    namespace String DEFAULT 'default',
    tenant_id String DEFAULT 'default'
)
ENGINE = MergeTree()
PARTITION BY toYYYYMM(timestamp)
ORDER BY (tenant_id, metric_name, timestamp)
TTL toDateTime(timestamp) + INTERVAL 30 DAY
SETTINGS index_granularity = 8192;

-- 1.4 Audit Logs Table (WITH all required backend columns)
CREATE TABLE IF NOT EXISTS otel.audit_logs (
    log_id String,
    timestamp DateTime64(3, 'UTC'),
    action Enum8('approve' = 1, 'reject' = 2, 'remediate' = 3, 'rollback' = 4, 'manual_intervention' = 5),
    incident_id String,
    agent_decision String,
    reasoning Text,
    user_id Nullable(String),
    outcome Enum8('success' = 1, 'failure' = 2, 'pending' = 3),
    tenant_id String DEFAULT 'default',
    metadata String DEFAULT '{}',
    actor String DEFAULT 'system',
    target String DEFAULT '',
    status String DEFAULT 'completed',
    details String DEFAULT ''
)
ENGINE = MergeTree()
PARTITION BY toYYYYMM(timestamp)
ORDER BY (tenant_id, timestamp, action)
TTL toDateTime(timestamp) + INTERVAL 365 DAY
SETTINGS index_granularity = 8192;

-- 1.5 Agent Audit Table (FIXED: added tenant_id for ORDER BY)
CREATE TABLE IF NOT EXISTS otel.agent_audit (
    audit_id String DEFAULT generateUUIDv4(),
    timestamp DateTime64(3, 'UTC') DEFAULT now64(3),
    incident_id String,
    step String,
    status String,
    details String DEFAULT '',
    agent_type Enum8('rca' = 1, 'remediation' = 2, 'forecasting' = 3, 'correlation' = 4) DEFAULT 'rca',
    llm_provider String DEFAULT '',
    llm_model String DEFAULT '',
    confidence_score Float32 DEFAULT 0.0,
    tenant_id String DEFAULT 'default'
)
ENGINE = MergeTree()
PARTITION BY toYYYYMM(timestamp)
ORDER BY (tenant_id, incident_id, timestamp)
TTL toDateTime(timestamp) + INTERVAL 90 DAY
SETTINGS index_granularity = 8192;

-- ============================================
-- STEP 2: Create Target Tables for Materialized Views
-- ============================================

DROP TABLE IF EXISTS otel.incidents_daily_stats;
DROP TABLE IF EXISTS otel.incidents_daily_stats_target;

CREATE TABLE otel.incidents_daily_stats_target (
    tenant_id String,
    date Date,
    severity Enum8('low' = 1, 'medium' = 2, 'high' = 3, 'critical' = 4),
    incident_count UInt64,
    auto_resolved_count UInt64,
    avg_mttr AggregateFunction(avg, Nullable(UInt32))
)
ENGINE = SummingMergeTree()
PARTITION BY toYYYYMM(date)
ORDER BY (tenant_id, date, severity)
SETTINGS index_granularity = 8192;

DROP TABLE IF EXISTS otel.metrics_hourly_avg;
DROP TABLE IF EXISTS otel.metrics_hourly_avg_target;

CREATE TABLE otel.metrics_hourly_avg_target (
    tenant_id String,
    metric_name String,
    hour DateTime,
    avg_value AggregateFunction(avg, Float64),
    max_value AggregateFunction(max, Float64),
    min_value AggregateFunction(min, Float64),
    sample_count AggregateFunction(count, Float64)
)
ENGINE = AggregatingMergeTree()
PARTITION BY toYYYYMM(hour)
ORDER BY (tenant_id, metric_name, hour)
SETTINGS index_granularity = 8192;

-- ============================================
-- STEP 3: Create Materialized Views
-- ============================================

CREATE MATERIALIZED VIEW otel.incidents_daily_stats
TO otel.incidents_daily_stats_target
AS SELECT
    tenant_id,
    toDate(timestamp) AS date,
    severity,
    count() AS incident_count,
    countIf(auto_resolved = true) AS auto_resolved_count,
    avgState(mttr_seconds) AS avg_mttr
FROM otel.incidents
WHERE status = 'resolved'
GROUP BY tenant_id, date, severity;

CREATE MATERIALIZED VIEW otel.metrics_hourly_avg
TO otel.metrics_hourly_avg_target
AS SELECT
    tenant_id,
    metric_name,
    toStartOfHour(timestamp) AS hour,
    avgState(value) AS avg_value,
    maxState(value) AS max_value,
    minState(value) AS min_value,
    countState() AS sample_count
FROM otel.metrics
GROUP BY tenant_id, metric_name, hour;

-- ============================================
-- STEP 4: Create Indexes
-- ============================================

ALTER TABLE otel.incidents ADD INDEX IF NOT EXISTS idx_description_bloom description TYPE tokenbf_v1(32768, 3, 0) GRANULARITY 1;
ALTER TABLE otel.metrics ADD INDEX IF NOT EXISTS idx_value_minmax value TYPE minmax GRANULARITY 1;

-- ============================================
-- STEP 5: Verification
-- ============================================

SELECT
    name,
    engine,
    total_rows,
    formatReadableSize(total_bytes) AS size
FROM system.tables
WHERE database = 'otel'
ORDER BY name
FORMAT Pretty;

SELECT count() AS total_tables FROM system.tables WHERE database = 'otel';

SELECT 'ClickHouse V5 initialization completed successfully! 9 tables with EXACT backend column match.' AS status;

-- ============================================
-- AIOps Platform - ClickHouse Schema
-- Complete initialization with all tables
-- ============================================

-- Create database
CREATE DATABASE IF NOT EXISTS otel;

-- ============================================
-- CORE TABLES
-- ============================================

-- Incidents table (FIXED - was missing!)
CREATE TABLE IF NOT EXISTS otel.incidents (
    incident_id String,
    type String,
    severity LowCardinality(String),
    status LowCardinality(String),
    confidence Float64,
    timestamp DateTime64(9),
    resolved_at Nullable(DateTime64(9)),
    description String,
    rootcause_service Nullable(String),
    affected_services Array(String),
    tenant Nullable(String),
    remediation_playbook Nullable(String),
    remediation_success Nullable(UInt8),
    remediation_timestamp Nullable(DateTime64(9))
)
ENGINE = MergeTree()
PARTITION BY toYYYYMM(timestamp)
ORDER BY (timestamp, incident_id, severity)
TTL timestamp + INTERVAL 90 DAY
SETTINGS index_granularity = 8192;

-- Evaluation runs table (FIXED - was missing!)
CREATE TABLE IF NOT EXISTS otel.evaluation_runs (
    scenario_id String,
    iteration UInt32,
    started_at DateTime64(9),
    detected_at Nullable(DateTime64(9)),
    remediated_at Nullable(DateTime64(9)),
    success UInt8,
    playbook String,
    mode String,
    incident_id String,
    mttr_minutes Nullable(Float64),
    detection_delay_seconds Nullable(Float64),
    created_at DateTime64(9) DEFAULT now64(9)
)
ENGINE = MergeTree()
PARTITION BY toYYYYMM(started_at)
ORDER BY (scenario_id, iteration, started_at)
TTL created_at + INTERVAL 90 DAY
SETTINGS index_granularity = 8192;

-- Metrics table
CREATE TABLE IF NOT EXISTS otel.metrics (
    timestamp DateTime64(9),
    service_name LowCardinality(String),
    metric_name LowCardinality(String),
    value Float64,
    labels Map(LowCardinality(String), String)
)
ENGINE = MergeTree()
PARTITION BY toYYYYMM(timestamp)
ORDER BY (service_name, metric_name, timestamp)
TTL timestamp + INTERVAL 30 DAY
SETTINGS index_granularity = 8192;

-- Audit logs table
CREATE TABLE IF NOT EXISTS otel.audit_logs (
    timestamp DateTime64(9) DEFAULT now64(9),
    action String,
    status LowCardinality(String),
    details String DEFAULT '',
    user_id Nullable(String),
    incident_id Nullable(String)
)
ENGINE = MergeTree()
PARTITION BY toDate(timestamp)
ORDER BY (timestamp, action)
TTL timestamp + INTERVAL 90 DAY
SETTINGS index_granularity = 8192;

-- Agent audit table (for DevInfra Agent)
CREATE TABLE IF NOT EXISTS otel.agent_audit (
    timestamp DateTime64(9) DEFAULT now64(9),
    incident_id String,
    step String,
    status String,
    details String
)
ENGINE = MergeTree()
PARTITION BY toYYYYMM(timestamp)
ORDER BY (incident_id, timestamp)
TTL timestamp + INTERVAL 90 DAY
SETTINGS index_granularity = 8192;

-- ============================================
-- SUPPORT TABLES
-- ============================================

-- Alert history
CREATE TABLE IF NOT EXISTS otel.alerts_history (
    alert_id String,
    alert_name String,
    severity LowCardinality(String),
    timestamp DateTime,
    labels Map(String, String)
)
ENGINE = MergeTree()
PARTITION BY toYYYYMM(timestamp)
ORDER BY (alert_name, timestamp)
SETTINGS index_granularity = 8192;

-- Model thresholds (ML)
CREATE TABLE IF NOT EXISTS otel.model_thresholds (
    metric_name String,
    threshold Float64,
    percentile Float64,
    updated_at DateTime
)
ENGINE = ReplacingMergeTree(updated_at)
ORDER BY metric_name
SETTINGS index_granularity = 8192;

-- ============================================
-- VERIFICATION
-- ============================================
SELECT 'ClickHouse schema initialized successfully' AS message;

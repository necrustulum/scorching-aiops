'use client';

import React, { useEffect, useState } from 'react';
import MetricsForecastCard from './components/MetricsForecastCard';
import { Toaster, toast } from 'react-hot-toast';
import {
  AlertTriangle,
  ShieldCheck,
  Zap,
  Clock,
  TrendingUp,
  Activity,
  ArrowRight,
  LucideIcon,
} from 'lucide-react';
import Link from 'next/link';
import { AgentStatusBadge, AgentStatus } from './components/AgentStatusBadge';

interface Incident {
  id: string;
  type: string;
  severity: 'critical' | 'high' | 'medium' | 'low';
  status: string;
  timestamp: string;
  description?: string;
  agent_status?: AgentStatus;
}

interface PlatformMetrics {
  mttr_minutes: number;
  rca_accuracy: number;
  autonomous_remediations: number;
  active_incidents: number;
  total_incidents: number;
  trends?: {
    active_incidents?: number;
    mttr_minutes?: number;
    rca_accuracy?: number;
    autonomous_remediations?: number;
  };
}

interface MetricCardProps {
  title: string;
  value: string | number;
  icon: LucideIcon;
  unit?: string;
  trend?: number | null;
  color?: 'blue' | 'green' | 'orange' | 'purple';
}

const MetricCard = ({
  title,
  value,
  icon: Icon,
  unit = '',
  trend = null,
  color = 'blue',
}: MetricCardProps) => {
  const colorClasses: Record<string, string> = {
    blue: 'from-indigo-500/15 to-blue-500/15 text-indigo-300',
    green: 'from-emerald-500/15 to-teal-500/15 text-emerald-300',
    orange: 'from-orange-500/15 to-amber-500/15 text-orange-300',
    purple: 'from-violet-500/15 to-purple-500/15 text-violet-300',
  };

  return (
    <div className="glass-card rounded-[28px]" style={{ padding: '2.5rem 2rem' }}>
      <div
        className="flex items-start justify-between"
        style={{ marginBottom: '1.5rem' }}
      >
        <div
          className={`bg-gradient-to-br ${colorClasses[color]} p-5 rounded-3xl backdrop-blur-sm border border-white/10`}
        >
          <Icon size={32} className="text-white" strokeWidth={1.5} />
        </div>
        {trend !== null && trend !== undefined && (
          <div
            className={`flex items-center text-xs font-semibold px-3 py-1.5 rounded-full ${
              trend > 0
                ? 'bg-emerald-500/10 text-emerald-300 border border-emerald-500/20'
                : 'bg-red-500/10 text-red-300 border border-red-500/20'
            }`}
          >
            <TrendingUp size={14} className="mr-1.5" strokeWidth={2} />
            {Math.abs(trend)}%
          </div>
        )}
      </div>
      <div style={{ marginBottom: '0.5rem' }}>
        <p className="text-xs font-medium text-white/50 uppercase tracking-wide">
          {title}
        </p>
      </div>
      <p className="text-4xl font-bold text-white tracking-tight">
        {value}
        <span className="text-xl font-medium ml-2 text-white/60">{unit}</span>
      </p>
    </div>
  );
};

const IncidentRow = ({ incident }: { incident: Incident }) => {
  const severityConfig: Record<
    Incident['severity'],
    { bg: string; border: string; text: string }
  > = {
    critical: {
      bg: 'bg-red-500/10',
      border: 'border-red-500/30',
      text: 'text-red-200',
    },
    high: {
      bg: 'bg-orange-500/10',
      border: 'border-orange-500/30',
      text: 'text-orange-200',
    },
    medium: {
      bg: 'bg-yellow-500/10',
      border: 'border-yellow-500/30',
      text: 'text-yellow-200',
    },
    low: {
      bg: 'bg-zinc-500/10',
      border: 'border-zinc-500/30',
      text: 'text-zinc-300',
    },
  };

  const config = severityConfig[incident.severity] || severityConfig.low;
  const agentStatus: AgentStatus = incident.agent_status ?? 'not_run';

  return (
    <Link href={`/aiops/incidents/${incident.id}`}>
      <div
        className="glass-interactive rounded-[24px]"
        style={{ padding: '1.5rem', marginBottom: '1rem' }}
      >
        <div className="flex items-center justify-between">
          <div className="flex flex-col gap-1">
            <div className="flex items-center space-x-6">
              <span
                className={`px-4 py-2 text-xs font-bold rounded-full border ${config.bg} ${config.border} ${config.text}`}
              >
                {incident.severity.toUpperCase()}
              </span>
              <span className="font-mono text-base text-indigo-300 group-hover:text-indigo-200 transition-colors">
                {incident.id}
              </span>
              <span className="text-sm text-white/70 hidden lg:block">
                {incident.type}
              </span>
            </div>
            <div className="flex items-center gap-3">
              <span className="text-xs text-white/50 capitalize">
                Status: {incident.status}
              </span>
              <AgentStatusBadge status={agentStatus} />
            </div>
          </div>
          <div className="flex items-center space-x-4">
            <span className="text-xs text-white/40">
              {new Date(incident.timestamp).toLocaleTimeString()}
            </span>
            <ArrowRight
              size={18}
              className="text-white/30 group-hover:text-white/70 group-hover:translate-x-2 transition-all duration-200"
              strokeWidth={2}
            />
          </div>
        </div>
      </div>
    </Link>
  );
};

export default function DashboardPage() {
  const [metrics, setMetrics] = useState<PlatformMetrics | null>(null);
  const [incidents, setIncidents] = useState<Incident[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    Promise.all([
      fetch('/api/metrics').then((res) => res.json()),
      fetch('/api/incidents?status=new&limit=10').then((res) => res.json()),
    ])
      .then(([metricsData, incidentsData]) => {
        setMetrics(metricsData);
        setIncidents(incidentsData.incidents || []);
      })
      .catch(() => toast.error('Failed to load dashboard data'))
      .finally(() => setLoading(false));
  }, []);

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <div className="glass-card p-12 text-center">
          <div className="w-14 h-14 border-4 border-white/20 border-t-indigo-400 rounded-full animate-spin mx-auto mb-6" />
          <p className="text-white text-lg">Loading dashboard...</p>
        </div>
      </div>
    );
  }

  return (
    <>
      <Toaster position="top-right" />

      {/* Header */}
      <section
        className="glass-card rounded-[28px]"
        style={{ padding: '2.5rem 2.5rem', marginBottom: '3rem' }}
      >
        <h1
          className="text-4xl font-bold text-white tracking-tight"
          style={{ marginBottom: '0.75rem' }}
        >
          Platform Overview
        </h1>
        <p className="text-white/65 text-base">
          Real-time monitoring and autonomous incident response
        </p>
      </section>

      {/* KPI Grid */}
      <section
        className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-8"
        style={{ marginBottom: '3rem' }}
      >
        <MetricCard
          title="Active Incidents"
          value={metrics?.active_incidents ?? 0}
          icon={AlertTriangle}
          trend={metrics?.trends?.active_incidents ?? -12}
          color="orange"
        />
        <MetricCard
          title="MTTR"
          value={metrics?.mttr_minutes?.toFixed(1) ?? '0.0'}
          icon={Clock}
          unit="min"
          trend={metrics?.trends?.mttr_minutes ?? -8}
          color="blue"
        />
        <MetricCard
          title="RCA Accuracy"
          value={((metrics?.rca_accuracy ?? 0) * 100).toFixed(0)}
          icon={ShieldCheck}
          unit="%"
          trend={metrics?.trends?.rca_accuracy ?? 5}
          color="green"
        />
        <MetricCard
          title="Auto Remediations (24h)"
          value={metrics?.autonomous_remediations ?? 0}
          icon={Zap}
          trend={metrics?.trends?.autonomous_remediations ?? 18}
          color="purple"
        />
      </section>

      <section
        className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-6"
        style={{ marginBottom: '3rem' }}
      >
        {/* Карточка прогноза Detect→Predict */}
        <MetricsForecastCard />
      </section>

      {/* Active Incidents */}
      <section
        className="glass-strong rounded-[28px]"
        style={{ padding: '3rem 2.5rem' }}
      >
        <div
          className="flex items-center justify-between"
          style={{ marginBottom: '2.5rem' }}
        >
          <h2 className="text-3xl font-bold text-white flex items-center">
            <Activity className="mr-4 text-indigo-400" size={32} strokeWidth={1.5} />
            Active Incidents
          </h2>
          <span className="text-white/40 text-sm">Last 24 hours</span>
        </div>
        <div>
          {incidents.length === 0 ? (
            <div
              className="text-center"
              style={{ paddingTop: '5rem', paddingBottom: '5rem' }}
            >
              <ShieldCheck
                className="w-20 h-20 text-emerald-400 mx-auto"
                strokeWidth={1.5}
                style={{ marginBottom: '2rem' }}
              />
              <p
                className="text-white text-2xl font-semibold"
                style={{ marginBottom: '0.75rem' }}
              >
                All Systems Operational
              </p>
              <p className="text-white/50 text-base">No active incidents detected</p>
            </div>
          ) : (
            incidents.map((inc) => <IncidentRow key={inc.id} incident={inc} />)
          )}
        </div>
      </section>
    </>
  );
}

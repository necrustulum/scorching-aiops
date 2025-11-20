'use client';

import React, { useEffect, useState } from 'react';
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

interface Incident {
  id: string;
  type: string;
  severity: 'critical' | 'high' | 'medium' | 'low';
  status: string;
  timestamp: string;
  description?: string;
}

interface PlatformMetrics {
  mttr_minutes: number;
  rca_accuracy: number;
  autonomous_remediations: number;
  active_incidents: number;
  total_incidents: number;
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
    <div className="glass-card p-10 rounded-[32px] hover:scale-[1.03] transition-all duration-300">
      <div className="flex items-start justify-between mb-8">
        <div
          className={`bg-gradient-to-br ${colorClasses[color]} p-6 rounded-3xl backdrop-blur-sm border border-white/10`}
        >
          <Icon size={36} className="text-white" strokeWidth={1.5} />
        </div>
        {trend !== null && trend !== undefined && (
          <div
            className={`flex items-center text-sm font-semibold px-4 py-2 rounded-full ${
              trend > 0 
                ? 'bg-emerald-500/10 text-emerald-300 border border-emerald-500/20' 
                : 'bg-red-500/10 text-red-300 border border-red-500/20'
            }`}
          >
            <TrendingUp size={16} className="mr-2" strokeWidth={2} />
            {Math.abs(trend)}%
          </div>
        )}
      </div>
      <p className="text-sm font-medium text-white/50 mb-3">{title}</p>
      <p className="text-6xl font-bold text-white tracking-tight">
        {value}
        <span className="text-3xl font-medium ml-2 text-white/60">{unit}</span>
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

  return (
    <Link href={`/incidents/${incident.id}`}>
      <div className="glass-interactive p-7 rounded-3xl mb-5 group">
        <div className="flex items-center justify-between">
          <div className="flex items-center space-x-8">
            <span
              className={`px-5 py-2.5 text-xs font-bold rounded-full border ${config.bg} ${config.border} ${config.text}`}
            >
              {incident.severity.toUpperCase()}
            </span>
            <span className="font-mono text-lg text-indigo-300 group-hover:text-indigo-200 transition-colors">
              {incident.id}
            </span>
            <span className="text-base text-white/60 hidden lg:block">
              {incident.type}
            </span>
          </div>
          <div className="flex items-center space-x-5">
            <span className="text-sm text-white/40">
              {new Date(incident.timestamp).toLocaleTimeString()}
            </span>
            <ArrowRight
              size={20}
              className="text-white/30 group-hover:text-white/70 group-hover:translate-x-2 transition-all duration-200"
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
        <div className="glass-card p-12 rounded-[32px] text-center">
          <div className="w-16 h-16 border-4 border-white/20 border-t-indigo-400 rounded-full animate-spin mx-auto mb-6" />
          <p className="text-white text-xl">Loading dashboard...</p>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-full space-y-12">
      <Toaster position="top-right" />

      {/* Header */}
      <div className="glass-card p-12 rounded-[32px]">
        <h1 className="text-6xl font-bold text-white mb-4 tracking-tight">Platform Overview</h1>
        <p className="text-white/50 text-xl">
          Real-time monitoring and autonomous incident response
        </p>
      </div>

      {/* KPI Grid - БОЛЬШОЙ GAP! */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-10">
        <MetricCard
          title="Active Incidents"
          value={metrics?.active_incidents ?? 0}
          icon={AlertTriangle}
          trend={-12}
          color="orange"
        />
        <MetricCard
          title="MTTR"
          value={metrics?.mttr_minutes?.toFixed(1) ?? '0.0'}
          icon={Clock}
          unit="min"
          trend={-8}
          color="blue"
        />
        <MetricCard
          title="RCA Accuracy"
          value={((metrics?.rca_accuracy ?? 0) * 100).toFixed(0)}
          icon={ShieldCheck}
          unit="%"
          trend={5}
          color="green"
        />
        <MetricCard
          title="Auto Remediations (24h)"
          value={metrics?.autonomous_remediations ?? 0}
          icon={Zap}
          trend={18}
          color="purple"
        />
      </div>

      {/* Active Incidents */}
      <div className="glass-strong p-12 rounded-[32px]">
        <div className="flex items-center justify-between mb-10">
          <h2 className="text-4xl font-bold text-white flex items-center">
            <Activity className="mr-5 text-indigo-400" size={38} strokeWidth={1.5} />
            Active Incidents
          </h2>
          <span className="text-white/40 text-base">Last 24 hours</span>
        </div>
        <div>
          {incidents.length === 0 ? (
            <div className="text-center py-20">
              <ShieldCheck className="w-24 h-24 text-emerald-400 mx-auto mb-8" strokeWidth={1.5} />
              <p className="text-white text-3xl font-semibold mb-3">
                All Systems Operational
              </p>
              <p className="text-white/40 text-lg">
                No active incidents detected
              </p>
            </div>
          ) : (
            incidents.map((inc) => (
              <IncidentRow key={inc.id} incident={inc} />
            ))
          )}
        </div>
      </div>
    </div>
  );
}

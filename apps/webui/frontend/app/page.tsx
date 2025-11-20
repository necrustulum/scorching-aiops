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
    blue: 'from-blue-500/20 to-purple-500/20 text-blue-400',
    green: 'from-green-500/20 to-emerald-500/20 text-green-400',
    orange: 'from-orange-500/20 to-red-500/20 text-orange-400',
    purple: 'from-purple-500/20 to-pink-500/20 text-purple-400',
  };

  return (
    <div className="glass-card p-6 rounded-3xl hover:scale-105 transition-transform duration-300">
      <div className="flex items-start justify-between mb-4">
        <div
          className={`bg-gradient-to-br ${colorClasses[color]} p-4 rounded-2xl backdrop-blur-sm border border-white/20`}
        >
          <Icon size={28} className="text-white" />
        </div>
        {trend !== null && trend !== undefined && (
          <div
            className={`flex items-center text-sm font-semibold ${
              trend > 0 ? 'text-green-400' : 'text-red-400'
            }`}
          >
            <TrendingUp size={16} className="mr-1" />
            {Math.abs(trend)}%
          </div>
        )}
      </div>
      <p className="text-sm font-medium text-white/70 mb-1">{title}</p>
      <p className="text-4xl font-bold text-white">
        {value}
        <span className="text-xl font-medium ml-1 text-white/80">{unit}</span>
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
      bg: 'bg-red-500/20',
      border: 'border-red-500/50',
      text: 'text-red-300',
    },
    high: {
      bg: 'bg-orange-500/20',
      border: 'border-orange-500/50',
      text: 'text-orange-300',
    },
    medium: {
      bg: 'bg-yellow-500/20',
      border: 'border-yellow-500/50',
      text: 'text-yellow-300',
    },
    low: {
      bg: 'bg-gray-500/20',
      border: 'border-gray-500/50',
      text: 'text-gray-300',
    },
  };

  const config = severityConfig[incident.severity] || severityConfig.low;

  return (
    <Link href={`/incidents/${incident.id}`}>
      <div className="glass-interactive p-4 rounded-2xl mb-3 group">
        <div className="flex items-center justify-between">
          <div className="flex items-center space-x-4">
            <span
              className={`px-3 py-1 text-xs font-bold rounded-full border ${config.bg} ${config.border} ${config.text}`}
            >
              {incident.severity.toUpperCase()}
            </span>
            <span className="font-mono text-sm text-blue-300 group-hover:text-blue-200 transition-colors">
              {incident.id}
            </span>
            <span className="text-sm text-white/80 hidden md:block">
              {incident.type}
            </span>
          </div>
          <div className="flex items-center space-x-3">
            <span className="text-xs text-white/60">
              {new Date(incident.timestamp).toLocaleTimeString()}
            </span>
            <ArrowRight
              size={16}
              className="text-white/40 group-hover:text-white/80 group-hover:translate-x-1 transition-all"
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
      <div className="min-h-screen gradient-bg flex items-center justify-center">
        <div className="glass-card p-8 rounded-3xl text-center">
          <div className="w-12 h-12 border-4 border-white/30 border-t-white rounded-full animate-spin mx-auto mb-4" />
          <p className="text-white">Loading dashboard...</p>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-full gradient-bg">
      <Toaster position="top-right" />

      <div className="max-w-7xl mx-auto space-y-8">
        {/* Header */}
        <div className="glass-card p-8 rounded-3xl">
          <h1 className="text-4xl font-bold text-white mb-2">Platform Overview</h1>
          <p className="text-white/70">
            Real-time monitoring and autonomous incident response
          </p>
        </div>

        {/* KPI Grid */}
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6">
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
        <div className="glass-strong p-8 rounded-3xl">
          <div className="flex items-center justify-between mb-6">
            <h2 className="text-2xl font-bold text-white flex items-center">
              <Activity className="mr-3 text-blue-400" />
              Active Incidents
            </h2>
            <span className="text-white/60 text-sm">Last 24 hours</span>
          </div>
          <div className="space-y-0">
            {incidents.length === 0 ? (
              <div className="text-center py-12">
                <ShieldCheck className="w-16 h-16 text-green-400 mx-auto mb-4" />
                <p className="text-white/80 text-xl font-semibold">
                  All Systems Operational
                </p>
                <p className="text-white/60 text-sm mt-2">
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
    </div>
  );
}

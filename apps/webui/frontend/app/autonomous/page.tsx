"use client";

/**
 * Autonomous Operations Dashboard - NoOps Vision
 * Показывает статистику self-healing и автономности платформы
 */

import React, { useState, useEffect } from "react";
import {
  Zap,
  TrendingUp,
  Activity,
  Clock,
  CheckCircle,
  UserX,
  BarChart3,
  ArrowUp,
  ArrowDown,
  Loader2,
} from "lucide-react";
import {
  LineChart,
  Line,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  ResponsiveContainer,
} from "recharts";

interface SelfHealingStats {
  total_incidents: number;
  auto_resolved: number;
  human_intervention: number;
  autonomy_rate: number;
  avg_time_to_auto_fix_seconds: number;
  top_auto_fixes: { type: string; count: number }[];
}

interface AutonomousAction {
  id: string;
  timestamp: string;
  incident_type: string;
  action_taken: string;
  success: boolean;
  time_to_resolve_seconds: number;
  service: string;
}

export default function AutonomousPage() {
  const [stats, setStats] = useState<SelfHealingStats | null>(null);
  const [history, setHistory] = useState<AutonomousAction[]>([]);
  const [timeline, setTimeline] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetchAllData();
    const interval = setInterval(fetchAllData, 30000); // Refresh every 30s
    return () => clearInterval(interval);
  }, []);

  const fetchAllData = async () => {
    try {
      const [statsRes, historyRes, timelineRes] = await Promise.all([
        fetch("http://localhost:8000/api/self-healing/stats"),
        fetch("http://localhost:8000/api/self-healing/history"),
        fetch("http://localhost:8000/api/self-healing/timeline"),
      ]);

      const statsData = await statsRes.json();
      const historyData = await historyRes.json();
      const timelineData = await timelineRes.json();

      setStats(statsData);
      setHistory(historyData);
      setTimeline(timelineData.timeline || []);
    } catch (err) {
      console.error("Failed to fetch autonomous data:", err);
    } finally {
      setLoading(false);
    }
  };

  if (loading || !stats) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-black">
        <Loader2 className="w-12 h-12 text-indigo-400 animate-spin" />
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-black p-8">
      {/* Header */}
      <header className="mb-8">
        <div className="flex items-center gap-4 mb-2">
          <Zap className="w-10 h-10 text-yellow-400" />
          <h1 className="text-4xl font-bold text-white">
            Autonomous Operations
          </h1>
        </div>
        <p className="text-slate-400">
          Self-healing platform statistics and autonomous remediation analytics
        </p>
      </header>

      {/* KPI Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6 mb-8">
        {/* Autonomy Rate */}
        <div className="glass-card rounded-3xl p-6">
          <div className="flex items-start justify-between mb-4">
            <div className="p-3 bg-gradient-to-br from-emerald-500/20 to-teal-500/20 rounded-2xl">
              <TrendingUp className="w-6 h-6 text-emerald-400" />
            </div>
            <div className="flex items-center gap-1 text-emerald-400 text-sm font-semibold">
              <ArrowUp className="w-4 h-4" />
              +12%
            </div>
          </div>
          <div className="mb-1">
            <div className="text-4xl font-bold text-white mb-1">
              {stats.autonomy_rate.toFixed(1)}%
            </div>
            <div className="text-sm text-slate-400">Autonomy Rate</div>
          </div>
          <div className="mt-4 h-2 bg-white/10 rounded-full overflow-hidden">
            <div
              className="h-full bg-gradient-to-r from-emerald-500 to-teal-400"
              style={{ width: `${stats.autonomy_rate}%` }}
            />
          </div>
        </div>

        {/* Auto-Resolved */}
        <div className="glass-card rounded-3xl p-6">
          <div className="flex items-start justify-between mb-4">
            <div className="p-3 bg-gradient-to-br from-blue-500/20 to-indigo-500/20 rounded-2xl">
              <CheckCircle className="w-6 h-6 text-blue-400" />
            </div>
            <div className="flex items-center gap-1 text-blue-400 text-sm font-semibold">
              <ArrowUp className="w-4 h-4" />
              +18
            </div>
          </div>
          <div className="mb-1">
            <div className="text-4xl font-bold text-white mb-1">
              {stats.auto_resolved}
            </div>
            <div className="text-sm text-slate-400">Auto-Resolved</div>
          </div>
          <div className="text-xs text-slate-500 mt-2">
            of {stats.total_incidents} total incidents
          </div>
        </div>

        {/* Avg Time to Fix */}
        <div className="glass-card rounded-3xl p-6">
          <div className="flex items-start justify-between mb-4">
            <div className="p-3 bg-gradient-to-br from-purple-500/20 to-pink-500/20 rounded-2xl">
              <Clock className="w-6 h-6 text-purple-400" />
            </div>
            <div className="flex items-center gap-1 text-emerald-400 text-sm font-semibold">
              <ArrowDown className="w-4 h-4" />
              -23%
            </div>
          </div>
          <div className="mb-1">
            <div className="text-4xl font-bold text-white mb-1">
              {Math.floor(stats.avg_time_to_auto_fix_seconds / 60)}m
            </div>
            <div className="text-sm text-slate-400">Avg Time to Fix</div>
          </div>
          <div className="text-xs text-slate-500 mt-2">
            {stats.avg_time_to_auto_fix_seconds}s average
          </div>
        </div>

        {/* Human Intervention */}
        <div className="glass-card rounded-3xl p-6">
          <div className="flex items-start justify-between mb-4">
            <div className="p-3 bg-gradient-to-br from-orange-500/20 to-red-500/20 rounded-2xl">
              <UserX className="w-6 h-6 text-orange-400" />
            </div>
            <div className="flex items-center gap-1 text-orange-400 text-sm font-semibold">
              <ArrowDown className="w-4 h-4" />
              -8
            </div>
          </div>
          <div className="mb-1">
            <div className="text-4xl font-bold text-white mb-1">
              {stats.human_intervention}
            </div>
            <div className="text-sm text-slate-400">Human Intervention</div>
          </div>
          <div className="text-xs text-slate-500 mt-2">
            {((stats.human_intervention / stats.total_incidents) * 100).toFixed(
              1,
            )}
            % of total
          </div>
        </div>
      </div>

      {/* Charts */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 mb-8">
        {/* Autonomy Trend */}
        <div className="glass-card rounded-3xl p-6">
          <h3 className="text-xl font-semibold text-white mb-4 flex items-center gap-2">
            <Activity className="w-5 h-5 text-indigo-400" />
            Autonomy Rate Trend
          </h3>
          <ResponsiveContainer width="100%" height={300}>
            <LineChart data={timeline}>
              <CartesianGrid strokeDasharray="3 3" stroke="#334155" />
              <XAxis
                dataKey="week"
                stroke="#94a3b8"
                style={{ fontSize: "12px" }}
              />
              <YAxis stroke="#94a3b8" style={{ fontSize: "12px" }} />
              <Tooltip
                contentStyle={{
                  backgroundColor: "#1e293b",
                  border: "1px solid #334155",
                  borderRadius: "8px",
                }}
              />
              <Legend />
              <Line
                type="monotone"
                dataKey="autonomy_rate"
                stroke="#6366f1"
                strokeWidth={3}
                name="Autonomy Rate (%)"
                dot={{ fill: "#6366f1", r: 4 }}
              />
            </LineChart>
          </ResponsiveContainer>
        </div>

        {/* Top Auto-Fixes */}
        <div className="glass-card rounded-3xl p-6">
          <h3 className="text-xl font-semibold text-white mb-4 flex items-center gap-2">
            <BarChart3 className="w-5 h-5 text-emerald-400" />
            Top Auto-Fix Actions
          </h3>
          <ResponsiveContainer width="100%" height={300}>
            <BarChart data={stats.top_auto_fixes}>
              <CartesianGrid strokeDasharray="3 3" stroke="#334155" />
              <XAxis
                dataKey="type"
                stroke="#94a3b8"
                style={{ fontSize: "11px" }}
                angle={-15}
                textAnchor="end"
                height={80}
              />
              <YAxis stroke="#94a3b8" style={{ fontSize: "12px" }} />
              <Tooltip
                contentStyle={{
                  backgroundColor: "#1e293b",
                  border: "1px solid #334155",
                  borderRadius: "8px",
                }}
              />
              <Bar
                dataKey="count"
                fill="#10b981"
                radius={[8, 8, 0, 0]}
                name="Incidents Fixed"
              />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>

      {/* Recent Autonomous Actions */}
      <div className="glass-card rounded-3xl p-6">
        <h3 className="text-xl font-semibold text-white mb-6 flex items-center gap-2">
          <Zap className="w-5 h-5 text-yellow-400" />
          Recent Autonomous Actions
        </h3>

        <div className="space-y-3">
          {history.slice(0, 8).map((action) => (
            <div
              key={action.id}
              className="flex items-center justify-between p-4 bg-white/5 border border-white/10 rounded-xl hover:bg-white/10 transition-colors"
            >
              <div className="flex items-center gap-4 flex-1">
                <div
                  className={`p-2 rounded-lg ${
                    action.success ? "bg-emerald-500/20" : "bg-red-500/20"
                  }`}
                >
                  {action.success ? (
                    <CheckCircle className="w-5 h-5 text-emerald-400" />
                  ) : (
                    <UserX className="w-5 h-5 text-red-400" />
                  )}
                </div>

                <div className="flex-1">
                  <div className="flex items-center gap-3 mb-1">
                    <span className="text-white font-medium">
                      {action.incident_type}
                    </span>
                    <span className="text-slate-400">→</span>
                    <span className="text-indigo-400 text-sm">
                      {action.action_taken}
                    </span>
                  </div>
                  <div className="text-xs text-slate-500">
                    {action.service} •{" "}
                    {new Date(action.timestamp).toLocaleString()}
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-4">
                <div className="text-right">
                  <div className="text-white font-mono text-sm">
                    {Math.floor(action.time_to_resolve_seconds / 60)}m{" "}
                    {action.time_to_resolve_seconds % 60}s
                  </div>
                  <div className="text-xs text-slate-500">Time to resolve</div>
                </div>

                <div
                  className={`px-3 py-1 rounded-full text-xs font-semibold ${
                    action.success
                      ? "bg-emerald-500/20 text-emerald-400"
                      : "bg-red-500/20 text-red-400"
                  }`}
                >
                  {action.success ? "Success" : "Failed"}
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

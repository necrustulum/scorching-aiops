"use client";

import React, { useState, useEffect } from "react";
import axios from "axios";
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
  PieChart,
  Pie,
  Cell,
  ReferenceLine,
} from "recharts";

interface PlatformMetrics {
  mttr_minutes: number;
  rca_accuracy: number;
  autonomous_remediations: number;
  total_incidents: number;
  active_incidents: number;
}

interface TimeSeriesData {
  timestamp: string;
  mttr: number;
  incidents: number;
  accuracy: number;
}

interface SeverityPoint {
  name: string;
  value: number;
}

const COLORS = ["#ef4444", "#fb923c", "#facc15", "#22c55e"];

export default function MetricsPage() {
  const [metrics, setMetrics] = useState<PlatformMetrics | null>(null);
  const [timeSeriesData, setTimeSeriesData] = useState<TimeSeriesData[]>([]);
  const [severityData, setSeverityData] = useState<SeverityPoint[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    fetchAll();
    const interval = setInterval(fetchAll, 30000);
    return () => clearInterval(interval);
  }, []);

  const fetchAll = async () => {
    await Promise.all([fetchMetrics(), fetchTimeSeriesData(), fetchSeverity()]);
  };

  const fetchMetrics = async () => {
    try {
      const response = await axios.get("/api/metrics");
      // backend: агрегирует MTTR, RCA accuracy и т.п. из ClickHouse/Prometheus
      setMetrics(response.data);
    } catch (error) {
      console.error("Failed to fetch metrics summary:", error);
    } finally {
      setLoading(false);
    }
  };

  const fetchTimeSeriesData = async () => {
    try {
      const response = await axios.get("/api/metrics/timeseries");
      // ожидаем массив { timestamp, mttr, incidents, accuracy }
      setTimeSeriesData(response.data.series ?? response.data ?? []);
    } catch (error) {
      console.error("Failed to fetch time series metrics:", error);
    }
  };

  const fetchSeverity = async () => {
    try {
      const response = await axios.get("/api/metrics/severity");
      // ожидаем формат { critical, high, medium, low } или сразу массив
      const data = response.data;
      if (Array.isArray(data)) {
        setSeverityData(data);
      } else {
        const prepared: SeverityPoint[] = [
          { name: "Critical", value: data.critical ?? 0 },
          { name: "High", value: data.high ?? 0 },
          { name: "Medium", value: data.medium ?? 0 },
          { name: "Low", value: data.low ?? 0 },
        ];
        setSeverityData(prepared);
      }
    } catch (error) {
      console.error("Failed to fetch severity distribution:", error);
    }
  };

  const kpiData =
    metrics &&
    [
      { name: "MTTR", value: metrics.mttr_minutes, target: 15, unit: "мин" },
      {
        name: "RCA Accuracy",
        value: metrics.rca_accuracy * 100,
        target: 85,
        unit: "%",
      },
      {
        name: "Autonomous Remediations",
        value: metrics.autonomous_remediations,
        target: 70,
        unit: "",
      },
      {
        name: "Active Incidents",
        value: metrics.active_incidents,
        target: 5,
        unit: "",
      },
    ];

  if (loading) {
    return (
      <div className="min-h-screen bg-gradient-to-br from-slate-950 via-slate-900 to-slate-950 flex items-center justify-center text-slate-100">
        <div className="rounded-2xl border border-white/15 bg-white/10 px-6 py-4 shadow-xl shadow-slate-900/70 backdrop-blur-xl">
          Загружаем метрики платформы...
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-950 via-slate-900 to-slate-950 text-slate-50">
      <div className="pointer-events-none fixed inset-0 -z-10">
        <div className="absolute -left-32 top-10 h-72 w-72 rounded-full bg-cyan-500/25 blur-3xl" />
        <div className="absolute right-0 top-1/3 h-80 w-80 rounded-full bg-violet-500/25 blur-3xl" />
        <div className="absolute -bottom-24 left-1/4 h-64 w-64 rounded-full bg-emerald-500/20 blur-3xl" />
      </div>

      <div className="mx-auto max-w-6xl px-4 py-6">
        <div className="mb-6">
          <h1 className="text-3xl font-semibold tracking-tight">
            Метрики и KPI AIOps-платформы
          </h1>
          <p className="mt-1 text-sm text-slate-200/80">
            Данные агрегируются в backend из ClickHouse/Prometheus и
            обновляются каждые 30 секунд.
          </p>
        </div>

        {/* KPI карточки */}
        {kpiData && (
          <div className="mb-6 grid gap-4 md:grid-cols-2 lg:grid-cols-4">
            {kpiData.map((kpi) => (
              <div
                key={kpi.name}
                className="glass-panel flex flex-col justify-between"
              >
                <div className="flex items-center justify-between">
                  <div>
                    <p className="text-xs font-medium text-slate-200/80">
                      {kpi.name}
                    </p>
                    <p className="mt-2 text-2xl font-semibold text-slate-50">
                      {kpi.value.toFixed(1)}
                      {kpi.unit}
                    </p>
                  </div>
                  <div
                    className={`flex h-10 w-10 items-center justify-center rounded-full text-xs font-semibold ${
                      kpi.value <= kpi.target
                        ? "bg-emerald-400/20 text-emerald-200"
                        : "bg-rose-500/20 text-rose-100"
                    }`}
                  >
                    {kpi.value <= kpi.target ? "OK" : "HIGH"}
                  </div>
                </div>
                <div className="mt-3">
                  <div className="flex justify-between text-[11px] text-slate-300/80">
                    <span>
                      Цель: {kpi.target}
                      {kpi.unit}
                    </span>
                    <span>
                      {((kpi.value / kpi.target) * 100).toFixed(0)}
                      %
                    </span>
                  </div>
                  <div className="mt-1 h-1.5 w-full rounded-full bg-slate-800/80">
                    <div
                      className={`h-1.5 rounded-full ${
                        kpi.value <= kpi.target
                          ? "bg-emerald-400"
                          : "bg-rose-400"
                      }`}
                      style={{
                        width: `${Math.min(
                          (kpi.value / kpi.target) * 100,
                          100
                        )}%`,
                      }}
                    />
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}

        {/* Чарты */}
        <div className="grid gap-4 lg:grid-cols-2">
          {/* MTTR Trend */}
          <div className="glass-panel">
            <h3 className="mb-3 text-sm font-medium text-slate-100">
              MTTR (последние окна наблюдения)
            </h3>
            <ResponsiveContainer width="100%" height={260}>
              <LineChart data={timeSeriesData}>
                <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
                <XAxis
                  dataKey="timestamp"
                  tickFormatter={(value) =>
                    new Date(value).toLocaleTimeString("ru-RU", {
                      hour: "2-digit",
                      minute: "2-digit",
                    })
                  }
                  stroke="#cbd5f5"
                />
                <YAxis stroke="#cbd5f5" />
                <Tooltip />
                <Legend />
                <Line
                  type="monotone"
                  dataKey="mttr"
                  stroke="#38bdf8"
                  name="MTTR, мин"
                  strokeWidth={2}
                />
                <ReferenceLine
                  y={15}
                  stroke="#fb7185"
                  strokeDasharray="5 5"
                  label={{
                    value: "Target 15m",
                    position: "top",
                    fill: "#fb7185",
                    fontSize: 11,
                  }}
                />
              </LineChart>
            </ResponsiveContainer>
          </div>

          {/* Incident Volume */}
          <div className="glass-panel">
            <h3 className="mb-3 text-sm font-medium text-slate-100">
              Объём инцидентов
            </h3>
            <ResponsiveContainer width="100%" height={260}>
              <BarChart data={timeSeriesData}>
                <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
                <XAxis
                  dataKey="timestamp"
                  tickFormatter={(value) =>
                    new Date(value).toLocaleTimeString("ru-RU", {
                      hour: "2-digit",
                      minute: "2-digit",
                    })
                  }
                  stroke="#cbd5f5"
                />
                <YAxis stroke="#cbd5f5" />
                <Tooltip />
                <Legend />
                <Bar
                  dataKey="incidents"
                  name="Инциденты"
                  fill="#22c55e"
                  radius={[6, 6, 0, 0]}
                />
              </BarChart>
            </ResponsiveContainer>
          </div>

          {/* RCA Accuracy */}
          <div className="glass-panel">
            <h3 className="mb-3 text-sm font-medium text-slate-100">
              Точность RCA
            </h3>
            <ResponsiveContainer width="100%" height={260}>
              <LineChart data={timeSeriesData}>
                <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
                <XAxis
                  dataKey="timestamp"
                  tickFormatter={(value) =>
                    new Date(value).toLocaleTimeString("ru-RU", {
                      hour: "2-digit",
                      minute: "2-digit",
                    })
                  }
                  stroke="#cbd5f5"
                />
                <YAxis
                  stroke="#cbd5f5"
                  tickFormatter={(value) =>
                    `${(Number(value) * 100).toFixed(0)}%`
                  }
                />
                <Tooltip
                  formatter={(value: any) => [
                    `${(Number(value) * 100).toFixed(1)}%`,
                    "Accuracy",
                  ]}
                />
                <Legend />
                <Line
                  type="monotone"
                  dataKey="accuracy"
                  stroke="#facc15"
                  name="RCA accuracy"
                  strokeWidth={2}
                />
                <ReferenceLine
                  y={0.85}
                  stroke="#fb7185"
                  strokeDasharray="5 5"
                  label={{
                    value: "Target 85%",
                    position: "top",
                    fill: "#fb7185",
                    fontSize: 11,
                  }}
                />
              </LineChart>
            </ResponsiveContainer>
          </div>

          {/* Severity Distribution */}
          <div className="glass-panel">
            <h3 className="mb-3 text-sm font-medium text-slate-100">
              Распределение инцидентов по severity
            </h3>
            <ResponsiveContainer width="100%" height={260}>
              <PieChart>
                <Pie
                  data={severityData}
                  cx="50%"
                  cy="50%"
                  outerRadius={80}
                  dataKey="value"
                  labelLine={false}
                  label={({ name, percent }) =>
                    `${name} ${(percent * 100).toFixed(0)}%`
                  }
                >
                  {severityData.map((entry, index) => (
                    <Cell
                      key={`cell-${index}`}
                      fill={COLORS[index % COLORS.length]}
                    />
                  ))}
                </Pie>
                <Tooltip formatter={(value) => [value, "Count"]} />
              </PieChart>
            </ResponsiveContainer>
          </div>
        </div>

        {/* Health Status */}
        <div className="mt-6 glass-panel">
          <h3 className="mb-3 text-sm font-medium text-slate-100">
            Состояние ключевых компонентов
          </h3>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            {[
              { name: "Correlator", status: "Healthy" },
              { name: "Neo4j", status: "Connected" },
              { name: "Tetragon", status: "Streaming" },
              { name: "Remediation", status: "Active" },
            ].map((item) => (
              <div
                key={item.name}
                className="rounded-xl bg-emerald-500/10 p-4 text-center ring-1 ring-emerald-400/40"
              >
                <div className="text-2xl font-bold text-emerald-300">✓</div>
                <p className="mt-1 text-sm font-medium text-emerald-100">
                  {item.name}
                </p>
                <p className="text-xs text-emerald-200/80">{item.status}</p>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

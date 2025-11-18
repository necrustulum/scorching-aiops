"use client";

import React, { useEffect, useState } from "react";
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
import { GlassPanel } from "../../components/GlassPanel";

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
    const fetchAll = async () => {
      await Promise.all([fetchMetrics(), fetchTimeSeries(), fetchSeverity()]);
    };

    const fetchMetrics = async () => {
      try {
        const res = await axios.get("/api/metrics");
        setMetrics(res.data);
      } catch (e) {
        console.error("Failed to fetch metrics summary", e);
      } finally {
        setLoading(false);
      }
    };

    const fetchTimeSeries = async () => {
      try {
        const res = await axios.get("/api/metrics/timeseries");
        // backend может вернуть { series: [...] } или просто массив
        const data = res.data;
        setTimeSeriesData(data.series ?? data ?? []);
      } catch (e) {
        console.error("Failed to fetch time series metrics", e);
      }
    };

    const fetchSeverity = async () => {
      try {
        const res = await axios.get("/api/metrics/severity");
        const data = res.data;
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
      } catch (e) {
        console.error("Failed to fetch severity distribution", e);
      }
    };

    fetchAll();
    const interval = setInterval(fetchAll, 30_000);
    return () => clearInterval(interval);
  }, []);

  const kpiData =
    metrics == null
      ? []
      : [
          {
            name: "MTTR",
            // защита от undefined
            value: Number(metrics.mttr_minutes ?? 0),
            target: 15,
            unit: " мин",
          },
          {
            name: "RCA accuracy",
            value: Number(metrics.rca_accuracy ?? 0),
            target: 0.85,
            unit: "",
          },
          {
            name: "Авто‑ремедиации",
            value: Number(metrics.autonomous_remediations ?? 0),
            target: 1,
            unit: "",
          },
        ];

  return (
    <div className="page-fade">
      <h1 className="text-3xl font-semibold tracking-tight text-slate-50">
        Метрики платформы
      </h1>
      <p className="mt-2 text-sm text-slate-200/80">
        MTTR, объём инцидентов, качество RCA и распределение по критичности.
      </p>

      {/* KPI‑плитки */}
      <div className="mt-4 grid gap-4 md:grid-cols-3">
        {kpiData.map((kpi) => {
          const value = kpi.value ?? 0;
          const target = kpi.target ?? 1;
          const ratio = target > 0 ? value / target : 0;

          return (
            <div
              key={kpi.name}
              className="glass-tile flex flex-col justify-between"
            >
              <div className="flex items-center justify-between">
                <p className="text-xs font-medium text-slate-200/80">
                  {kpi.name}
                </p>
                <div
                  className={`flex h-9 w-9 items-center justify-center rounded-full text-[11px] font-semibold ${
                    value >= target
                      ? "bg-emerald-400/20 text-emerald-200"
                      : "bg-rose-500/20 text-rose-100"
                  }`}
                >
                  {value >= target ? "OK" : "HIGH"}
                </div>
              </div>

              <p className="mt-2 text-2xl font-semibold text-slate-50">
                {kpi.name === "RCA accuracy"
                  ? `${(value * 100).toFixed(1)}%`
                  : `${value.toFixed(1)}${kpi.unit}`}
              </p>

              <div className="mt-3 flex justify-between text-[11px] text-slate-300/80">
                <span>
                  Цель: {target}
                  {kpi.unit}
                </span>
                <span>{(ratio * 100).toFixed(0)}% от цели</span>
              </div>

              <div className="mt-1 h-1.5 w-full rounded-full bg-slate-800/80">
                <div
                  className={`h-1.5 rounded-full ${
                    value >= target ? "bg-emerald-400" : "bg-rose-400"
                  }`}
                  style={{
                    width: `${Math.min(ratio * 100, 100).toFixed(0)}%`,
                  }}
                />
              </div>
            </div>
          );
        })}
      </div>

      {/* Графики */}
      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <GlassPanel>
          <h2 className="mb-3 text-sm font-medium text-slate-100">
            MTTR во времени
          </h2>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={timeSeriesData}>
                <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
                <XAxis
                  dataKey="timestamp"
                  tickFormatter={(value: string) =>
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
                  name="MTTR"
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
        </GlassPanel>

        <GlassPanel>
          <h2 className="mb-3 text-sm font-medium text-slate-100">
            Объём инцидентов
          </h2>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={timeSeriesData}>
                <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
                <XAxis
                  dataKey="timestamp"
                  tickFormatter={(value: string) =>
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
        </GlassPanel>

        <GlassPanel>
          <h2 className="mb-3 text-sm font-medium text-slate-100">
            Точность RCA
          </h2>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={timeSeriesData}>
                <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
                <XAxis
                  dataKey="timestamp"
                  tickFormatter={(value: string) =>
                    new Date(value).toLocaleTimeString("ru-RU", {
                      hour: "2-digit",
                      minute: "2-digit",
                    })
                  }
                  stroke="#cbd5f5"
                />
                <YAxis
                  stroke="#cbd5f5"
                  tickFormatter={(value: number) =>
                    `${(Number(value) * 100).toFixed(0)}%`
                  }
                />
                <Tooltip
                  formatter={(value: any) =>
                    `${(Number(value) * 100).toFixed(1)}%`
                  }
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
        </GlassPanel>

        <GlassPanel>
          <h2 className="mb-3 text-sm font-medium text-slate-100">
            Распределение по критичности
          </h2>
          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie
                  data={severityData}
                  dataKey="value"
                  cx="50%"
                  cy="50%"
                  outerRadius={80}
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
                <Tooltip formatter={(value: any) => `${value} инцидентов`} />
              </PieChart>
            </ResponsiveContainer>
          </div>
        </GlassPanel>
      </div>

      {/* Health status */}
      <div className="mt-6 glass-panel">
        <h2 className="mb-3 text-sm font-medium text-slate-100">
          Состояние подсистем
        </h2>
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
              <div className="text-2xl font-bold text-emerald-300">●</div>
              <p className="mt-1 text-sm font-medium text-emerald-100">
                {item.name}
              </p>
              <p className="text-xs text-emerald-200/80">{item.status}</p>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

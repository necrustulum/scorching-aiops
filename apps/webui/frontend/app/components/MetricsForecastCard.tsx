// apps/webui/frontend/app/components/MetricsForecastCard.tsx
"use client";

import React, { useEffect, useState } from "react";
import { TrendingUp, Activity, AlertCircle } from "lucide-react";
import { toast } from "react-hot-toast";
import { fetchAPI, ApiError } from "@/lib/api";

interface TimeSeriesPoint {
  timestamp: string;
  mttr?: number | null;
  incidents: number;
}

interface MetricsTimeSeriesResponse {
  series: TimeSeriesPoint[];
  forecastincidentsnexthour?: number | null;
  forecastmttrnexthour?: number | null;
}

export default function MetricsForecastCard() {
  const [data, setData] = useState<MetricsTimeSeriesResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const load = async () => {
      setLoading(true);
      setError(null);

      try {
        // Use new fetch wrapper
        const result = await fetchAPI<MetricsTimeSeriesResponse>(
          "/api/metrics/timeseries?windowhours=4&stepminutes=10",
          {
            cache: "no-store" as RequestCache,
            timeout: 10000, // 10 seconds
          },
        );

        setData(result);
      } catch (e) {
        console.error("[MetricsForecastCard] Load error:", e);

        if (e instanceof ApiError) {
          const errorMsg =
            e.status === 0
              ? "Backend is offline. Please start the backend server."
              : e.status === 408
                ? "Request timeout. Backend is slow."
                : e.message;

          setError(errorMsg);
          toast.error(errorMsg, { duration: 5000 });
        } else {
          setError("Failed to load predictive metrics");
          toast.error("Failed to load predictive metrics");
        }
      } finally {
        setLoading(false);
      }
    };

    load();
  }, []);

  const latest = data?.series?.[data.series.length - 1];
  const forecastIncidents = data?.forecastincidentsnexthour ?? null;
  const forecastMttr = data?.forecastmttrnexthour ?? null;

  return (
    <section className="glass-card rounded-3xl p-6 lg:p-7">
      <div className="flex items-center justify-between mb-4">
        <div className="flex items-center gap-3">
          <div className="h-9 w-9 rounded-2xl bg-gradient-to-br from-emerald-400 via-green-500 to-cyan-500 flex items-center justify-center shadow-lg shadow-emerald-500/40">
            <TrendingUp size={18} className="text-white" />
          </div>
          <div>
            <h2 className="text-lg font-semibold text-white">
              Predictive AIOps
            </h2>
            <p className="text-xs text-white/60">
              Forecast for the next hour (incidents &amp; MTTR)
            </p>
          </div>
        </div>
      </div>

      {loading ? (
        <div className="flex items-center gap-3 text-white/70 text-sm">
          <div className="animate-spin w-4 h-4 border-2 border-white/30 border-t-white rounded-full" />
          <span>Loading predictive metrics…</span>
        </div>
      ) : error ? (
        <div className="flex items-center gap-3 p-4 bg-red-500/10 border border-red-500/30 rounded-2xl">
          <AlertCircle className="w-5 h-5 text-red-400" />
          <p className="text-sm text-red-300">{error}</p>
        </div>
      ) : !data ? (
        <p className="text-sm text-white/60">No data available.</p>
      ) : (
        <div className="grid grid-cols-2 gap-4 mt-2">
          {/* Incidents forecast */}
          <div className="rounded-2xl bg-white/5 border border-white/10 p-4">
            <div className="flex items-center justify-between mb-1.5">
              <span className="text-[11px] uppercase tracking-wide text-white/50">
                Incidents (next hour)
              </span>
              <Activity size={14} className="text-emerald-300" />
            </div>
            <p className="text-2xl font-semibold text-white">
              {forecastIncidents !== null ? forecastIncidents.toFixed(1) : "—"}
            </p>
            <p className="text-[11px] text-white/40 mt-1">
              Last window:{" "}
              <span className="font-mono">
                {latest ? latest.incidents : "—"}
              </span>
            </p>
          </div>

          {/* MTTR forecast */}
          <div className="rounded-2xl bg-white/5 border border-white/10 p-4">
            <div className="flex items-center justify-between mb-1.5">
              <span className="text-[11px] uppercase tracking-wide text-white/50">
                MTTR (next hour, min)
              </span>
            </div>
            <p className="text-2xl font-semibold text-white">
              {forecastMttr !== null ? forecastMttr.toFixed(1) : "—"}
            </p>
            <p className="text-[11px] text-white/40 mt-1">
              Last window:{" "}
              <span className="font-mono">
                {latest?.mttr != null ? latest.mttr.toFixed(1) : "—"}
              </span>
            </p>
          </div>
        </div>
      )}
    </section>
  );
}

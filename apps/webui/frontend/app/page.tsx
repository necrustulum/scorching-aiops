"use client";

import React, { useEffect, useState } from "react";
import axios from "axios";
import { GlassPanel } from "../components/GlassPanel";

interface OverviewMetrics {
  mttrminutes: number;
  rcaaccuracy: number;
  autonomousremediations: number;
  totalincidents: number;
  activeincidents: number;
}

export default function OverviewPage() {
  const [metrics, setMetrics] = useState<OverviewMetrics | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const fetchMetrics = async () => {
      try {
        const res = await axios.get("/api/metrics");
        setMetrics(res.data);
      } catch (e) {
        console.error("Failed to fetch overview metrics", e);
      } finally {
        setLoading(false);
      }
    };

    fetchMetrics();
    const interval = setInterval(fetchMetrics, 30_000);
    return () => clearInterval(interval);
  }, []);

  const fmt = (v?: number) =>
    typeof v === "number" ? v.toFixed(1) : "—";

  return (
    <div className="page-fade">
      <h1 className="text-2xl sm:text-3xl md:text-4xl font-semibold tracking-tight text-slate-50">
        Обзор AIOps‑платформы
      </h1>
      <p className="mt-1 text-xs sm:text-sm text-slate-200/80">
        Инциденты, RCA‑графы, авто‑ремедиации и DevOps‑агент в одном стеклянном интерфейсе поверх Kubernetes и GitOps.
      </p>

      <div className="mt-5 grid gap-4 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
        <GlassPanel>
          <h2 className="text-sm font-medium text-slate-100">
            Сводка по инцидентам
          </h2>
          <p className="mt-1 text-xs text-slate-300/85">
            MTTR, точность RCA и доля полностью автономных ремедиаций.
          </p>

          <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <div className="glass-panel bg-slate-950/80 p-4 ring-1 ring-white/5">
              <p className="text-xs font-medium text-slate-200/80">
                MTTR
              </p>
              <p className="mt-2 text-2xl font-semibold text-slate-50">
                {loading ? "…" : `${fmt(metrics?.mttrminutes)} мин`}
              </p>
              <p className="mt-1 text-11px text-slate-300/80">
                Среднее время восстановления по всем инцидентам.
              </p>
            </div>

            <div className="glass-panel bg-slate-950/80 p-4 ring-1 ring-white/5">
              <p className="text-xs font-medium text-slate-200/80">
                Точность RCA
              </p>
              <p className="mt-2 text-2xl font-semibold text-slate-50">
                {loading ? "…" : `${fmt(metrics?.rcaaccuracy * 100)}%`}
              </p>
              <p className="mt-1 text-11px text-slate-300/80">
                Доля инцидентов с корректно найденной корневой причиной.
              </p>
            </div>

            <div className="glass-panel bg-slate-950/80 p-4 ring-1 ring-white/5">
              <p className="text-xs font-medium text-slate-200/80">
                Авто‑ремедиации
              </p>
              <p className="mt-2 text-2xl font-semibold text-emerald-300">
                {loading ? "…" : metrics?.autonomousremediations ?? "—"}
              </p>
              <p className="mt-1 text-11px text-slate-300/80">
                Успешные canary / rollback без участия оператора.
              </p>
            </div>

            <div className="glass-panel bg-slate-950/80 p-4 ring-1 ring-white/5">
              <p className="text-xs font-medium text-slate-200/80">
                Всего инцидентов
              </p>
              <p className="mt-2 text-2xl font-semibold text-slate-50">
                {loading ? "…" : metrics?.totalincidents ?? "—"}
              </p>
            </div>

            <div className="glass-panel bg-slate-950/80 p-4 ring-1 ring-white/5">
              <p className="text-xs font-medium text-slate-200/80">
                Активные инциденты
              </p>
              <p className="mt-2 text-2xl font-semibold text-amber-300">
                {loading ? "…" : metrics?.activeincidents ?? "—"}
              </p>
            </div>
          </div>
        </GlassPanel>

        <GlassPanel>
          <h2 className="text-sm font-medium text-slate-100">
            Поток AIOps
          </h2>
          <p className="mt-1 text-xs text-slate-300/85">
            OTEL / Prometheus / eBPF‑телеметрия → Neo4j‑граф RCA → LLM‑агент DevInfra, который генерирует план, diff и GitOps‑деплой.
          </p>
          <ul className="mt-4 space-y-2 text-xs text-slate-200/85">
            <li>
              Сбор метрик, логов и eBPF‑событий для микросервисов kind‑кластера.
            </li>
            <li>
              Построение каузального графа инцидента в Neo4j и оценка доверия к RCA.
            </li>
            <li>
              DevInfra‑агент планирует ремедиацию, генерирует YAML/patch и применяет через Argo CD.
            </li>
          </ul>
        </GlassPanel>
      </div>
    </div>
  );
}

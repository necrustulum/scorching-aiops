"use client";

import React, { useState, useEffect } from "react";
import axios from "axios";
import { GlassPanel } from "../../../components/GlassPanel";
import RCAGraph from "../../components/RCAGraph";

interface Incident {
  id: string;
  type: string;
  confidence: number;
  timestamp: string;
  description: string;
  severity: "low" | "medium" | "high" | "critical";
  status: "new" | "investigating" | "remediating" | "resolved" | "failed";
  remediationplaybook?: string;
  remediationsuccess?: boolean;
}

interface RCAGraphData {
  nodes: {
    id: string;
    labels: string[];
    properties: Record<string, any>;
  }[];
  relationships: {
    id: string;
    type: string;
    start: string;
    end: string;
    properties: Record<string, any>;
  }[];
}

interface IncidentExplanation {
  incidentid: string;
  explanation: string;
  model: string;
}

export default function IncidentsPage() {
  const [incidents, setIncidents] = useState<Incident[]>([]);
  const [selectedIncident, setSelectedIncident] = useState<Incident | null>(
    null,
  );
  const [rcaGraph, setRcaGraph] = useState<RCAGraphData | null>(null);
  const [explanation, setExplanation] =
    useState<IncidentExplanation | null>(null);
  const [loading, setLoading] = useState(true);
  const [remediating, setRemediating] = useState<string | null>(null);
  const [loadingExplanation, setLoadingExplanation] = useState(false);
  const [explanationError, setExplanationError] = useState<string | null>(null);

  useEffect(() => {
    const fetchIncidents = async () => {
      try {
        const res = await axios.get("/api/incidents");
        setIncidents(res.data.incidents ?? res.data ?? []);
      } catch (e) {
        console.error("Failed to fetch incidents", e);
      } finally {
        setLoading(false);
      }
    };

    fetchIncidents();
    const interval = setInterval(fetchIncidents, 10_000);
    return () => clearInterval(interval);
  }, []);

  const fetchRCA = async (incidentId: string) => {
    try {
      const res = await axios.get(`/api/incidents/${incidentId}/rca`);
      setRcaGraph(res.data);
    } catch (e) {
      console.error("Failed to fetch RCA", e);
    }
  };

  const fetchExplanation = async (incidentId: string) => {
    setLoadingExplanation(true);
    setExplanationError(null);
    try {
      const res = await axios.get(
        `/api/incidents/${incidentId}/explanation`,
      );
      setExplanation(res.data);
    } catch (e: any) {
      console.error("Failed to fetch RCA explanation", e);
      setExplanation(null);
      setExplanationError(
        e?.response?.data?.detail ??
          "Не удалось получить объяснение от LLM.",
      );
    } finally {
      setLoadingExplanation(false);
    }
  };

  const triggerRemediation = async (incidentId: string) => {
    setRemediating(incidentId);
    try {
      await axios.post(`/api/remediate/${incidentId}`);
      const res = await axios.get("/api/incidents");
      setIncidents(res.data.incidents ?? res.data ?? []);
    } catch (e) {
      console.error("Failed to trigger remediation", e);
    } finally {
      setRemediating(null);
    }
  };

  const selectIncident = (incident: Incident) => {
    setSelectedIncident(incident);
    setExplanation(null);
    setExplanationError(null);
    fetchRCA(incident.id);
  };

  const handleExplainClick = () => {
    if (!selectedIncident) return;
    fetchExplanation(selectedIncident.id);
  };

  const getStatusColor = (status: Incident["status"]) => {
    switch (status) {
      case "new":
        return "bg-rose-500/20 text-rose-100 border border-rose-300/40";
      case "investigating":
        return "bg-amber-500/20 text-amber-100 border border-amber-300/40";
      case "remediating":
        return "bg-sky-500/20 text-sky-100 border border-sky-300/40";
      case "resolved":
        return "bg-emerald-500/20 text-emerald-100 border border-emerald-300/40";
      case "failed":
        return "bg-red-600/20 text-red-100 border border-red-400/50";
      default:
        return "bg-slate-500/20 text-slate-100 border border-slate-300/40";
    }
  };

  const getSeverityColor = (severity: Incident["severity"]) => {
    switch (severity) {
      case "critical":
        return "bg-red-500 shadow-red-500/60";
      case "high":
        return "bg-orange-500 shadow-orange-500/60";
      case "medium":
        return "bg-amber-400 shadow-amber-400/60";
      case "low":
        return "bg-emerald-400 shadow-emerald-400/60";
      default:
        return "bg-slate-400 shadow-slate-400/60";
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-gradient-to-br from-slate-950 via-slate-900 to-slate-950 flex items-center justify-center text-slate-100">
        <div className="rounded-2xl border border-white/15 bg-white/10 px-6 py-4 shadow-xl shadow-slate-900/70 backdrop-blur-xl">
          Загрузка инцидентов...
        </div>
      </div>
    );
  }

  return (
    <div className="page-fade">
      {/* блок заголовка страницы */}
      <div className="space-y-2 mb-6">
        <h1 className="text-2xl sm:text-3xl md:text-4xl font-semibold tracking-tight text-slate-50">
          Инциденты и RCA
        </h1>
        <p className="text-xs sm:text-sm text-slate-200/80">
          Живой список инцидентов, результаты автоматического RCA, запуск авто‑ремедиаций
          и объяснения LLM по графу Neo4j.
        </p>
      </div>

      <div className="grid gap-6 md:gap-8 lg:grid-cols-[minmax(0,0.7fr)_minmax(0,1fr)] xl:grid-cols-[minmax(0,0.75fr)_minmax(0,1.25fr)]">        {/* Левая колонка — список инцидентов */}
        <GlassPanel className="flex flex-col">
          <div className="mb-4 flex items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-medium text-slate-100">
                Последние инциденты
              </h2>
              <p className="text-xs text-slate-300/80">
                Выбери инцидент слева, чтобы посмотреть детали и граф RCA.
              </p>
            </div>
            <span className="rounded-full bg-slate-900/70 px-2.5 py-1 text-11px font-medium text-slate-200/80 ring-1 ring-slate-600/60">
              {incidents.length} шт.
            </span>
          </div>

          <div className="mt-0 flex-1 space-y-2 overflow-hidden rounded-2xl bg-slate-950/70 p-3 md:p-4 ring-1 ring-white/5">
            {incidents.length === 0 ? (
              <div className="flex h-40 items-center justify-center px-2 text-xs text-slate-400">
                Пока нет инцидентов в Neo4j — запусти генерацию или демо‑скрипт.
              </div>
            ) : (
              <div className="max-h-[560px] space-y-1 overflow-y-auto pr-1">
                {incidents.map((incident) => (
                  <button
                    key={incident.id}
                    type="button"
                    onClick={() => selectIncident(incident)}
                    className={`w-full rounded-2xl px-3.5 py-2.5 text-left text-xs transition-colors ${
                      selectedIncident?.id === incident.id
                        ? "bg-white/15 ring-1 ring-white/60"
                        : "bg-slate-900/70 ring-1 ring-white/10 hover:bg-slate-800/70"
                    }`}
                  >
                    <div className="mb-1 flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span
                          className={`inline-flex h-5 w-5 items-center justify-center rounded-full text-[10px] font-semibold text-slate-950 shadow ${getSeverityColor(
                            incident.severity,
                          )}`}
                        >
                          {incident.severity === "critical"
                            ? "P0"
                            : incident.severity === "high"
                            ? "P1"
                            : incident.severity === "medium"
                            ? "P2"
                            : "P3"}
                        </span>
                        <h4 className="line-clamp-1 text-[12px] font-medium text-slate-50">
                          {incident.type || "Неизвестный тип"}
                        </h4>
                      </div>

                      <span
                        className={`inline-flex items-center rounded-full px-2 py-0.5 text-11px font-medium ${getStatusColor(
                          incident.status,
                        )}`}
                      >
                        {incident.status}
                      </span>
                    </div>

                    <p className="mb-2 line-clamp-2 text-[11px] text-slate-200/85">
                      {incident.description}
                    </p>

                    <div className="flex items-center justify-between text-[11px] text-slate-300/80">
                      <span>
                        {(incident.confidence * 100).toFixed(1)}% доверия
                      </span>
                      <span>
                        {new Date(incident.timestamp).toLocaleString("ru-RU")}
                      </span>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>
        </GlassPanel>

        {/* Правая колонка — RCA‑граф и LLM‑объяснение */}
        <div className="space-y-6 md:space-y-8">
          <GlassPanel>
            {selectedIncident ? (
              <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-lg font-semibold text-slate-50">
                    {selectedIncident.type}
                  </h2>
                  <p className="text-xs text-slate-300/85">
                    ID:{" "}
                    <span className="font-mono text-slate-200">
                      {selectedIncident.id}
                    </span>
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-11px font-medium ${getStatusColor(
                      selectedIncident.status,
                    )}`}
                  >
                    {selectedIncident.status}
                  </span>
                  <span className="inline-flex items-center rounded-full bg-slate-900/80 px-2.5 py-0.5 text-11px text-slate-200/90 ring-1 ring-slate-600/60">
                    {(selectedIncident.confidence * 100).toFixed(1)}% RCA
                  </span>
                  <button
                    type="button"
                    onClick={handleExplainClick}
                    disabled={loadingExplanation}
                    className="glass-button text-xs"
                  >
                    {loadingExplanation
                      ? "LLM объясняет..."
                      : "Пояснить RCA (LLM)"}
                  </button>
                  {selectedIncident.status === "new" && (
                    <button
                      type="button"
                      onClick={() => triggerRemediation(selectedIncident.id)}
                      disabled={remediating === selectedIncident.id}
                      className="glass-button glass-button-secondary text-xs"
                    >
                      {remediating === selectedIncident.id
                        ? "Запуск ремедиации..."
                        : "Auto‑remediation"}
                    </button>
                  )}
                </div>
              </div>
            ) : (
              <div className="mb-2 text-sm text-slate-300/85">
                Выбери инцидент слева, чтобы увидеть граф RCA, auto‑remediation
                и объяснение LLM.
              </div>
            )}

            <div className="overflow-hidden rounded-2xl border border-white/10 bg-slate-950/70">
              {rcaGraph && rcaGraph.nodes?.length > 0 ? (
                <RCAGraph
                  nodes={rcaGraph.nodes}
                  relationships={rcaGraph.relationships.map((rel) => ({
                    id: rel.id,
                    type: rel.type,
                    source: rel.start,
                    target: rel.end,
                    properties: rel.properties,
                  }))}
                  height="420px"
                />
              ) : (
                <div className="flex h-[260px] items-center justify-center text-xs text-slate-400">
                  {selectedIncident
                    ? "Для выбранного инцидента пока нет RCA‑графа в Neo4j."
                    : "Нет выбранного инцидента — выбери его в списке слева."}
                </div>
              )}
            </div>
          </GlassPanel>

          <GlassPanel>
            <h3 className="mb-3 text-sm font-medium text-slate-100">
              Объяснение инцидента (LLM)
            </h3>
            {explanationError && (
              <div className="mb-2 rounded-xl bg-red-500/10 px-3 py-2 text-xs text-red-100 ring-1 ring-red-400/40">
                {explanationError}
              </div>
            )}
            {explanation ? (
              <pre className="max-h-60 overflow-y-auto whitespace-pre-wrap text-[11px] leading-relaxed text-slate-100/95">
                {explanation.explanation}
              </pre>
            ) : loadingExplanation ? (
              <div className="text-xs text-slate-300/85">
                LLM формирует объяснение по каузальному графу RCA...
              </div>
            ) : (
              <div className="mt-1 text-xs text-slate-400">
                Нажми «Пояснить RCA (LLM)», чтобы получить текстовое описание
                корневой причины и сделанных ремедиаций.
              </div>
            )}
          </GlassPanel>
        </div>
      </div>
    </div>
  );
}

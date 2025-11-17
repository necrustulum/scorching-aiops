"use client";

import React, { useState, useEffect } from "react";
import axios from "axios";

interface Incident {
  id: string;
  type: string;
  confidence: number;
  timestamp: string;
  description: string;
  severity: "low" | "medium" | "high" | "critical";
  status: "new" | "investigating" | "remediating" | "resolved" | "failed";
  remediation_playbook?: string;
  remediation_success?: boolean;
}

interface RCAGraph {
  nodes: Array<{
    id: string;
    labels: string[];
    properties: Record<string, any>;
  }>;
  relationships: Array<{
    id: string;
    type: string;
    start: string;
    end: string;
    properties: Record<string, any>;
  }>;
}

interface IncidentExplanation {
  incident_id: string;
  explanation: string;
  model: string;
}

export default function IncidentsPage() {
  const [incidents, setIncidents] = useState<Incident[]>([]);
  const [selectedIncident, setSelectedIncident] = useState<Incident | null>(
    null
  );
  const [rcaGraph, setRcaGraph] = useState<RCAGraph | null>(null);
  const [explanation, setExplanation] = useState<IncidentExplanation | null>(
    null
  );
  const [loading, setLoading] = useState(true);
  const [remediating, setRemediating] = useState<string | null>(null);
  const [loadingExplanation, setLoadingExplanation] = useState(false);
  const [explanationError, setExplanationError] = useState<string | null>(null);

  useEffect(() => {
    fetchIncidents();
    const interval = setInterval(fetchIncidents, 10000);
    return () => clearInterval(interval);
  }, []);

  const fetchIncidents = async () => {
    try {
      const response = await axios.get("/api/incidents");
      setIncidents(response.data.incidents ?? response.data ?? []);
    } catch (error) {
      console.error("Failed to fetch incidents:", error);
    } finally {
      setLoading(false);
    }
  };

  const fetchRCA = async (incidentId: string) => {
    try {
      const response = await axios.get(`/api/incidents/${incidentId}/rca`);
      setRcaGraph(response.data);
    } catch (error) {
      console.error("Failed to fetch RCA:", error);
    }
  };

  const fetchExplanation = async (incidentId: string) => {
    setLoadingExplanation(true);
    setExplanationError(null);
    try {
      const response = await axios.get(
        `/api/incidents/${incidentId}/explanation`
      );
      setExplanation(response.data);
    } catch (error: any) {
      console.error("Failed to fetch RCA explanation:", error);
      setExplanation(null);
      setExplanationError(
        error?.response?.data?.detail ??
          "Не удалось получить LLM‑объяснение для этого инцидента."
      );
    } finally {
      setLoadingExplanation(false);
    }
  };

  const triggerRemediation = async (incidentId: string) => {
    setRemediating(incidentId);
    try {
      await axios.post(`/api/remediate/${incidentId}`);
      await fetchIncidents();
    } catch (error) {
      console.error("Failed to trigger remediation:", error);
    } finally {
      setRemediating(null);
    }
  };

  const selectIncident = (incident: Incident) => {
    setSelectedIncident(incident);
    setExplanation(null);
    setExplanationError(null);
    fetchRCA(incident.id);
    // LLM‑объяснение можно подгружать сразу или по кнопке; здесь подгружаем лениво
  };

  const handleExplainClick = () => {
    if (!selectedIncident) return;
    fetchExplanation(selectedIncident.id);
  };

  const getStatusColor = (status: string) => {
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

  const getSeverityColor = (severity: string) => {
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
          Загружаем инциденты...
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

      <div className="mx-auto flex min-h-screen max-w-6xl flex-col px-4 py-6">
        <div className="mb-6">
          <h1 className="text-3xl font-semibold tracking-tight">
            Инциденты и RCA
          </h1>
          <p className="mt-1 text-sm text-slate-200/80">
            Живой список инцидентов, результаты автоматического RCA, запуск
            авто‑ремедиаций и пояснения LLM по графу Neo4j.
          </p>
        </div>

        <div className="grid gap-5 lg:grid-cols-3">
          {/* Список инцидентов */}
          <div className="rounded-2xl border border-white/15 bg-white/10 p-4 shadow-xl shadow-slate-900/60 backdrop-blur-2xl lg:col-span-1">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-sm font-medium text-slate-100">
                Последние инциденты
              </h2>
              <span className="text-xs text-slate-300/80">
                {incidents.length} шт.
              </span>
            </div>
            <div className="divide-y divide-white/10">
              {incidents.map((incident) => (
                <button
                  key={incident.id}
                  onClick={() => selectIncident(incident)}
                  className={`w-full cursor-pointer rounded-xl px-3 py-3 text-left transition-colors ${
                    selectedIncident?.id === incident.id
                      ? "bg-white/15 shadow-inner shadow-cyan-500/30"
                      : "hover:bg-white/10"
                  }`}
                >
                  <div className="mb-2 flex items-center justify-between">
                    <span
                      className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-medium ${getStatusColor(
                        incident.status
                      )}`}
                    >
                      {incident.status}
                    </span>
                    <span
                      className={`h-3 w-3 rounded-full shadow ${getSeverityColor(
                        incident.severity
                      )}`}
                    />
                  </div>
                  <h4 className="mb-1 text-sm font-medium text-slate-50">
                    {incident.type}
                  </h4>
                  <p className="mb-2 line-clamp-2 text-xs text-slate-200/80">
                    {incident.description}
                  </p>
                  <div className="flex items-center justify-between text-[11px] text-slate-300/80">
                    <span>{(incident.confidence * 100).toFixed(1)}% conf.</span>
                    <span>
                      {new Date(incident.timestamp).toLocaleString("ru-RU")}
                    </span>
                  </div>
                </button>
              ))}
            </div>
          </div>

          {/* Детали инцидента + RCA + LLM‑объяснение */}
          <div className="rounded-2xl border border-white/15 bg-white/10 p-4 shadow-xl shadow-slate-900/60 backdrop-blur-2xl lg:col-span-2">
            {selectedIncident ? (
              <>
                <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h3 className="text-lg font-semibold text-slate-50">
                      Детали инцидента
                    </h3>
                    <p className="text-xs text-slate-200/80">
                      ID: {selectedIncident.id}
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {selectedIncident.status === "new" && (
                      <button
                        onClick={() => triggerRemediation(selectedIncident.id)}
                        disabled={remediating === selectedIncident.id}
                        className="glass-button"
                      >
                        {remediating === selectedIncident.id
                          ? "Запуск ремедиации..."
                          : "Auto-Remediate"}
                      </button>
                    )}
                    <button
                      onClick={handleExplainClick}
                      disabled={loadingExplanation}
                      className="glass-button glass-button-secondary"
                    >
                      {loadingExplanation
                        ? "LLM‑объяснение..."
                        : "Пояснить RCA (LLM)"}
                    </button>
                  </div>
                </div>

                <div className="mb-6 grid gap-4 md:grid-cols-2">
                  <div className="rounded-xl bg-slate-950/60 p-4 ring-1 ring-white/10">
                    <h4 className="mb-3 text-xs font-semibold uppercase tracking-wide text-slate-300">
                      Основная информация
                    </h4>
                    <dl className="space-y-2 text-sm">
                      <div>
                        <dt className="text-slate-300/80">Тип</dt>
                        <dd className="text-slate-50">
                          {selectedIncident.type}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-slate-300/80">Severity</dt>
                        <dd className="capitalize text-slate-50">
                          {selectedIncident.severity}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-slate-300/80">Confidence</dt>
                        <dd className="text-slate-50">
                          {(selectedIncident.confidence * 100).toFixed(1)}%
                        </dd>
                      </div>
                    </dl>
                  </div>

                  <div className="rounded-xl bg-slate-950/60 p-4 ring-1 ring-white/10">
                    <h4 className="mb-3 text-xs font-semibold uppercase tracking-wide text-slate-300">
                      Таймлайн
                    </h4>
                    <dl className="space-y-2 text-sm">
                      <div>
                        <dt className="text-slate-300/80">Обнаружен</dt>
                        <dd className="text-slate-50">
                          {new Date(
                            selectedIncident.timestamp
                          ).toLocaleString("ru-RU")}
                        </dd>
                      </div>
                      {selectedIncident.remediation_playbook && (
                        <div>
                          <dt className="text-slate-300/80">Playbook</dt>
                          <dd className="text-slate-50">
                            {selectedIncident.remediation_playbook}
                          </dd>
                        </div>
                      )}
                      {selectedIncident.remediation_success !== undefined && (
                        <div>
                          <dt className="text-slate-300/80">
                            Результат ремедиации
                          </dt>
                          <dd className="text-slate-50">
                            {selectedIncident.remediation_success
                              ? "успешно"
                              : "ошибка"}
                          </dd>
                        </div>
                      )}
                    </dl>
                  </div>
                </div>

                <div className="space-y-4">
                  <div>
                    <h4 className="mb-3 text-sm font-semibold text-slate-100">
                      Root Cause Analysis (граф Neo4j)
                    </h4>
                    {rcaGraph ? (
                      <div className="rounded-xl bg-slate-950/60 p-4 ring-1 ring-white/10">
                        <div className="text-xs text-slate-300/80">
                          {rcaGraph.nodes.length} узлов,{" "}
                          {rcaGraph.relationships.length} связей в графе RCA.
                        </div>
                        <div className="mt-3 flex h-64 items-center justify-center rounded-lg bg-slate-900/80 text-xs text-slate-400">
                          {/* сюда можно подвесить vis-network / cytoscape.js */}
                          Визуализация графа RCA (Neo4j)
                        </div>
                      </div>
                    ) : (
                      <div className="rounded-xl bg-slate-950/60 p-6 text-center text-sm text-slate-400 ring-1 ring-white/10">
                        Для выбранного инцидента пока нет данных RCA.
                      </div>
                    )}
                  </div>

                  <div>
                    <h4 className="mb-2 text-sm font-semibold text-slate-100">
                      LLM‑объяснение RCA
                    </h4>
                    <p className="mb-2 text-xs text-slate-300/80">
                      Объяснение строится локальной моделью Refact по подграфу
                      инцидента в Neo4j и метрикам платформы; это baseline
                      реализация, совместимая с современными подходами SynergyRCA
                      и обзорами AIOps в эпоху LLM. 
                    </p>
                    <div className="rounded-xl bg-slate-950/60 p-4 ring-1 ring-white/10">
                      {loadingExplanation && (
                        <div className="text-xs text-slate-300/80">
                          Модель формирует объяснение...
                        </div>
                      )}
                      {!loadingExplanation && explanationError && (
                        <div className="text-xs text-rose-200/90">
                          {explanationError}
                        </div>
                      )}
                      {!loadingExplanation && explanation && (
                        <div className="space-y-2 text-sm text-slate-100">
                          <div className="text-[11px] text-slate-400">
                            Модель: {explanation.model}
                          </div>
                          <div className="whitespace-pre-wrap">
                            {explanation.explanation}
                          </div>
                        </div>
                      )}
                      {!loadingExplanation &&
                        !explanation &&
                        !explanationError && (
                          <div className="text-xs text-slate-400">
                            Нажми «Пояснить RCA (LLM)», чтобы получить
                            текстовое объяснение для этого инцидента.
                          </div>
                        )}
                    </div>
                  </div>
                </div>
              </>
            ) : (
              <div className="flex h-full items-center justify-center text-sm text-slate-300">
                Выбери инцидент слева, чтобы посмотреть детали, граф RCA и
                LLM‑объяснение.
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

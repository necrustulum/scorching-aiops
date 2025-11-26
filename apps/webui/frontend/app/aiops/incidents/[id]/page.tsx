'use client';

import React, { useEffect, useState, useCallback } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { Toaster, toast } from 'react-hot-toast';
import {
  Bot,
  Share2,
  AlertCircle,
  ArrowLeft,
  CheckCircle,
  XCircle,
  Clock,
  Zap,
  Play,
} from 'lucide-react';
import RCAGraph from '../../../components/RCAGraph';

interface IncidentDetails {
  id: string;
  type: string;
  severity: string;
  status: string;
  description: string;
  confidence: number;
  timestamp: string;
  remediation_playbook?: string;

  // поля от AIOps‑backend / Neo4j
  remediationsuccess?: boolean;
  lastchangebranch?: string;
  validationerrors?: Record<string, any> | null;
}

// RCA‑граф
interface RcaGraphData {
  nodes: {
    id: string;
    type?: string;
    labels: string[];
    properties: Record<string, any>;
  }[];
  relationships: {
    id: string;
    type: string;
    source: string;
    target: string;
    properties: Record<string, any>;
  }[];
}

// AI‑объяснение + список доков, которые агент читал
interface Explanation {
  explanation: string;
  model: string;
  docs_urls?: string[];
}

// Agent Timeline (то, что возвращает /api/incidents/{id}/agent-audit)
interface AgentAuditEntry {
  timestamp: string;
  incident_id: string;
  step: string;
  status: string;
  details: string;
}

export default function IncidentDetailPage() {
  const params = useParams();
  const router = useRouter();
  const id = params.id as string;

  const [incident, setIncident] = useState<IncidentDetails | null>(null);
  const [explanation, setExplanation] = useState<Explanation | null>(null);
  const [loading, setLoading] = useState(true);

  // RCA‑граф
  const [rcaGraph, setRcaGraph] = useState<RcaGraphData | null>(null);
  const [rcaLoading, setRcaLoading] = useState<boolean>(true);

  // DevInfra: vLLM primary, Ollama fallback
  const [devinfraModel, setDevinfraModel] = useState<string>('qwen2.5-coder:1.5b');
  const [devinfraModels, setDevinfraModels] = useState<string[]>([]);
  const [devinfraLoadingModels, setDevinfraLoadingModels] = useState(false);

  const [devinfraPlan, setDevinfraPlan] = useState<any | null>(null);
  const [devinfraPlanLoading, setDevinfraPlanLoading] = useState(false);
  const [devinfraApplyLoading, setDevinfraApplyLoading] = useState(false);
  const [devinfraDryRun, setDevinfraDryRun] = useState<boolean>(true);
  const [devinfraLastResult, setDevinfraLastResult] = useState<any | null>(null);

  // AIOps Orchestrator (agentic loop)
  const [agentRunning, setAgentRunning] = useState(false);
  const [agentState, setAgentState] = useState<any | null>(null);
  const [agentAudit, setAgentAudit] = useState<AgentAuditEntry[]>([]);
  const [agentError, setAgentError] = useState<string | null>(null);

  useEffect(() => {
    if (!id) return;

    setRcaLoading(true);
    setLoading(true);

    Promise.all([
      fetch(`/api/incidents/${id}`).then((r) => r.json()),
      fetch(`/api/incidents/${id}/explanation`).then((r) => r.json()).catch(() => null),
      fetch(`/api/incidents/${id}/rca`).then((r) => r.json()).catch(() => null),
    ])
      .then(([incData, explData, rcaData]) => {
        setIncident(incData);
        setExplanation(explData);
        if (rcaData && rcaData.nodes) {
          setRcaGraph(rcaData);
        }
      })
      .catch(() => toast.error('Failed to load incident'))
      .finally(() => {
        setLoading(false);
        setRcaLoading(false);
      });
  }, [id]);

  // DevInfra: vLLM primary, Ollama fallback
  useEffect(() => {
    const loadDevinfraModels = async () => {
      setDevinfraLoadingModels(true);
      try {
        const res = await fetch('/api/providers');
        if (!res.ok) throw new Error('Failed to load providers');
        const data = (await res.json()) as {
          providers: { name: string; models: string[] }[];
        };

        const primary =
          data.providers.find((p) => p.name === 'vllm') ||
          data.providers.find((p) => p.name === 'ollama');

        if (primary && primary.models.length > 0) {
          setDevinfraModels(primary.models);
          if (!primary.models.includes(devinfraModel)) {
            setDevinfraModel(primary.models[0]);
          }
        }
      } catch (e) {
        console.error(e);
        toast.error('Failed to load DevInfra models');
      } finally {
        setDevinfraLoadingModels(false);
      }
    };

    loadDevinfraModels().catch(console.error);
  }, [devinfraModel]);

  // Загрузка Agent Timeline
  const loadAgentAudit = useCallback(async () => {
    if (!id) return;
    try {
      const res = await fetch(`/api/incidents/${encodeURIComponent(id)}/agent-audit`);
      if (!res.ok) throw new Error(await res.text());
      const data = (await res.json()) as AgentAuditEntry[];
      setAgentAudit(data || []);
    } catch (e) {
      console.error('Failed to load agent audit', e);
    }
  }, [id]);

  useEffect(() => {
    loadAgentAudit().catch(console.error);
  }, [loadAgentAudit]);

  const handleFeedback = async (isFalsePositive: boolean) => {
    const toastId = toast.loading('Submitting feedback...');
    try {
      const res = await fetch(`/api/feedback`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          incident_id: id,
          is_false_positive: isFalsePositive,
          comment: `User feedback from WebUI`,
        }),
      });

      if (!res.ok) throw new Error();
      toast.success('Thanks! AI will learn from this feedback.', { id: toastId });
    } catch {
      toast.error('Failed to submit feedback', { id: toastId });
    }
  };

  const handleGenerateDevinfraPlan = async () => {
    if (!incident) return;
    setDevinfraPlanLoading(true);
    setDevinfraLastResult(null);
    const toastId = toast.loading('Generating DevInfra plan...');

    try {
      const res = await fetch(`/api/incidents/${incident.id}/devinfra-plan`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: devinfraModel,
          dry_run: true,
        }),
      });

      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || 'Failed to generate plan');

      setDevinfraPlan(data);
      toast.success('Plan generated', { id: toastId });
    } catch (e) {
      toast.error(`DevInfra plan error: ${(e as Error).message}`, { id: toastId });
    } finally {
      setDevinfraPlanLoading(false);
    }
  };

  const handleApplyDevinfraPlan = async () => {
    if (!incident) return;
    setDevinfraApplyLoading(true);
    const toastId = toast.loading(
      devinfraDryRun ? 'Validating changes (dry run)...' : 'Applying DevInfra changes...',
    );

    try {
      const res = await fetch(`/api/incidents/${incident.id}/devinfra-apply`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: devinfraModel,
          dry_run: devinfraDryRun,
        }),
      });

      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || 'Failed to apply plan');

      setDevinfraLastResult(data);

      // перезагружаем инцидент, чтобы обновить статус / remediationsuccess
      try {
        const incRes = await fetch(`/api/incidents/${incident.id}`);
        const incData = await incRes.json();
        setIncident(incData);
      } catch (e) {
        console.error('Failed to refresh incident after apply', e);
      }

      toast.success(
        devinfraDryRun ? 'Validation completed' : 'DevInfra remediation executed',
        { id: toastId },
      );
    } catch (e) {
      toast.error(`DevInfra apply error: ${(e as Error).message}`, { id: toastId });
    } finally {
      setDevinfraApplyLoading(false);
    }
  };

  // Запуск AIOps‑агента (оркестратора)
  const handleRunAgent = async () => {
    if (!incident) return;
    setAgentRunning(true);
    setAgentError(null);
    const toastId = toast.loading('Running AIOps agent...');

    try {
      const res = await fetch('/api/aiops/incidents/run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          incident_id: incident.id,
          max_attempts: 2,
          auto_apply: false, // в проде держим только dry-run
        }),
      });

      const data = await res.json();
      if (!res.ok) throw new Error(data.detail || 'Agent run failed');

      setAgentState(data.state || {});
      toast.success('AIOps agent run completed', { id: toastId });

      // обновляем таймлайн и инцидент
      await loadAgentAudit();
      try {
        const incRes = await fetch(`/api/incidents/${incident.id}`);
        const incData = await incRes.json();
        setIncident(incData);
      } catch (e) {
        console.error('Failed to refresh incident after agent run', e);
      }
    } catch (e) {
      console.error(e);
      setAgentError((e as Error).message);
      toast.error('AIOps agent error', { id: toastId });
    } finally {
      setAgentRunning(false);
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen gradient-bg flex items-center justify-center">
        <div className="glass-card p-8 rounded-3xl text-white text-center">
          <div className="animate-spin w-12 h-12 border-4 border-white/30 border-t-white rounded-full mx-auto mb-4" />
          <p>Loading incident analysis...</p>
        </div>
      </div>
    );
  }

  if (!incident) {
    return (
      <div className="min-h-screen gradient-bg flex items-center justify-center">
        <div className="glass-card p-8 rounded-3xl text-white text-center">
          <XCircle className="w-16 h-16 mx-auto mb-4 text-red-400" />
          <p className="text-xl font-semibold mb-2">Incident not found</p>
          <button
            onClick={() => router.back()}
            className="mt-4 glass-interactive px-6 py-2 rounded-xl"
          >
            Go Back
          </button>
        </div>
      </div>
    );
  }

  const severityColors = {
    critical: 'text-red-400 bg-red-500/20 border-red-500/50',
    high: 'text-orange-400 bg-orange-500/20 border-orange-500/50',
    medium: 'text-yellow-400 bg-yellow-500/20 border-yellow-500/50',
    low: 'text-gray-400 bg-gray-500/20 border-gray-500/50',
  };

  const agentStatus = agentState?.status as string | undefined;

  return (
    <div className="min-h-screen gradient-bg-warm p-8">
      <Toaster />
      <div className="max-w-7xl mx-auto space-y-6">
        {/* Back Button */}
        <button
          onClick={() => router.back()}
          className="glass-interactive px-6 py-3 rounded-2xl text-white font-medium flex items-center space-x-2 hover:scale-105 transition-transform"
        >
          <ArrowLeft size={20} />
          <span>Back to Dashboard</span>
        </button>

        {/* Header */}
        <div className="glass-strong p-8 rounded-3xl">
          <div className="flex items-start justify-between">
            <div className="flex-1">
              <h1 className="text-3xl font-bold text-white mb-2">Incident Analysis</h1>
              <p className="text-white/70 font-mono text-sm">{incident.id}</p>
              <div className="flex items-center gap-4 mt-4">
                <span
                  className={`px-4 py-2 rounded-full text-sm font-bold border ${
                    severityColors[incident.severity as keyof typeof severityColors] ||
                    severityColors.low
                  }`}
                >
                  {incident.severity.toUpperCase()}
                </span>
                <span className="text-white/60 flex items-center gap-2">
                  <Clock size={16} />
                  {new Date(incident.timestamp).toLocaleString()}
                </span>
              </div>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {/* Main Content */}
          <div className="lg:col-span-2 space-y-6">
            {/* Summary */}
            <div className="glass-card p-8 rounded-3xl">
              <h2 className="text-2xl font-semibold text-white mb-6">Incident Summary</h2>
              <div className="grid grid-cols-2 gap-6">
                <div>
                  <p className="text-white/60 text-sm mb-1">Type</p>
                  <p className="text-white font-semibold">{incident.type}</p>
                </div>
                <div>
                  <p className="text-white/60 text-sm mb-1">Status</p>
                  <p className="text-white font-semibold capitalize">{incident.status}</p>
                </div>
                <div>
                  <p className="text-white/60 text-sm mb-1">Remediation status</p>
                  <p className="text-white font-semibold flex items-center gap-2">
                    {incident.remediationsuccess === true && (
                      <>
                        <CheckCircle size={16} className="text-emerald-400" />
                        <span>Auto‑remediated via DevInfra</span>
                      </>
                    )}
                    {incident.remediationsuccess === false && (
                      <>
                        <XCircle size={16} className="text-red-400" />
                        <span>Change failed</span>
                      </>
                    )}
                    {incident.remediationsuccess === undefined && (
                      <span className="text-white/70">Not executed</span>
                    )}
                  </p>
                </div>
                <div>
                  <p className="text-white/60 text-sm mb-1">Confidence</p>
                  <p className="text-white font-semibold">
                    {(incident.confidence * 100).toFixed(0)}%
                  </p>
                </div>
                {incident.remediation_playbook && (
                  <div>
                    <p className="text-white/60 text-sm mb-1">Remediation</p>
                    <p className="text-white font-semibold flex items-center gap-2">
                      <Zap size={16} className="text-yellow-400" />
                      {incident.remediation_playbook}
                    </p>
                  </div>
                )}
                <div className="col-span-2">
                  <p className="text-white/60 text-sm mb-1">Description</p>
                  <p className="text-white">{incident.description}</p>
                </div>
                {incident.lastchangebranch && (
                  <div>
                    <p className="text-white/60 text-sm mb-1">Last change branch</p>
                    <p className="text-white font-mono text-xs">
                      {incident.lastchangebranch}
                    </p>
                  </div>
                )}
                {incident.validationerrors && (
                  <div className="col-span-2">
                    <p className="text-white/60 text-sm mb-1">Validation errors</p>
                    <pre className="text-[11px] font-mono text-red-300 bg-black/60 rounded-xl p-3 max-h-32 overflow-auto border border-red-500/40">
                      {JSON.stringify(incident.validationerrors, null, 2)}
                    </pre>
                  </div>
                )}
              </div>
            </div>

            {/* AI Analysis */}
            <div className="glass-strong rounded-3xl" style={{ padding: '2.5rem' }}>
              <div
                className="flex items-center gap-3"
                style={{ marginBottom: '2rem' }}
              >
                <div
                  className="rounded-3xl bg-gradient-to-br from-cyan-400 via-blue-500 to-indigo-600 flex items-center justify-center shadow-xl shadow-blue-500/40"
                  style={{ height: '56px', width: '56px' }}
                >
                  <Bot className="text-white" size={28} strokeWidth={1.5} />
                </div>
                <div>
                  <h2 className="text-2xl font-bold text-white">AI-Generated Explanation</h2>
                  <p className="text-white/60 text-sm">LLM-powered root cause summary</p>
                </div>
              </div>

              {!explanation ? (
                <div
                  className="text-center"
                  style={{ paddingTop: '4rem', paddingBottom: '4rem' }}
                >
                  <Bot
                    className="w-20 h-20 text-indigo-400/70 mx-auto"
                    strokeWidth={1.5}
                    style={{ marginBottom: '2rem' }}
                  />
                  <p
                    className="text-white text-2xl font-semibold"
                    style={{ marginBottom: '0.75rem' }}
                  >
                    No AI explanation available
                  </p>
                  <p className="text-white/55 text-sm">
                    Explanation will appear once RCA graph and diagnostics are available
                    for this incident.
                  </p>
                </div>
              ) : (
                <div
                  className="glass-dark rounded-3xl border-2 border-indigo-500/30"
                  style={{ padding: '2rem' }}
                >
                  <div className="flex items-start gap-4">
                    <div className="bg-gradient-to-br from-indigo-500 to-purple-600 p-3 rounded-2xl shrink-0">
                      <Bot size={24} className="text-white" />
                    </div>
                    <div className="flex-1 min-w-0">
                      <p className="text-white/90 whitespace-pre-wrap leading-relaxed">
                        {explanation.explanation}
                      </p>
                      <div className="mt-4 pt-4 border-t border-white/10 flex items-center justify-between">
                        <span className="text-white/40 text-xs font-mono">
                          Model: {explanation.model}
                        </span>
                        {explanation.docs_urls && explanation.docs_urls.length > 0 && (
                          <span className="text-white/40 text-[11px]">
                            Docs: {explanation.docs_urls.length}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>

                  {explanation.docs_urls && explanation.docs_urls.length > 0 && (
                    <div className="mt-3 border-t border-white/10 pt-3">
                      <p className="text-white/60 text-xs mb-1">Docs consulted</p>
                      <ul className="list-disc list-inside text-xs text-blue-200 space-y-1">
                        {explanation.docs_urls.map((u) => (
                          <li key={u}>
                            <a
                              href={u}
                              target="_blank"
                              rel="noreferrer"
                              className="hover:underline"
                            >
                              {u}
                            </a>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Sidebar */}
          <div className="space-y-6">
            {/* RCA Graph */}
            <div
              className="glass-card rounded-3xl"
              style={{ padding: '2.25rem' }}
            >
              <div
                className="flex items-center justify-between"
                style={{ marginBottom: '1.75rem' }}
              >
                <div className="flex items-center gap-3">
                  <div
                    className="rounded-3xl bg-gradient-to-br from-purple-400 via-pink-500 to-rose-500 flex items-center justify-center shadow-xl shadow-purple-500/40"
                    style={{ height: '48px', width: '48px' }}
                  >
                    <Share2 className="text-white" size={24} strokeWidth={1.5} />
                  </div>
                  <div>
                    <h3 className="text-lg font-semibold text-white">Root Cause Graph</h3>
                    <p className="text-white/60 text-xs">
                      Causal dependencies from Neo4j
                    </p>
                  </div>
                </div>
              </div>

              {rcaLoading ? (
                <div className="bg-white/5 rounded-xl p-8 text-center border border-white/10">
                  <div className="animate-spin w-8 h-8 border-2 border-white/30 border-t-white rounded-full mx-auto mb-3" />
                  <p className="text-white/70 text-sm">Building RCA graph…</p>
                </div>
              ) : !rcaGraph || rcaGraph.nodes.length === 0 ? (
                <div className="bg-white/5 rounded-xl p-8 text-center border border-white/10">
                  <AlertCircle className="w-10 h-10 text-amber-400 mx-auto mb-3" />
                  <p className="text-white text-sm font-medium mb-1">
                    No RCA graph available
                  </p>
                  <p className="text-white/55 text-xs">
                    Correlator has not produced a causal graph for this incident yet.
                  </p>
                </div>
              ) : (
                <div className="bg-black/40 rounded-2xl border border-white/10 p-3">
                  <RCAGraph
                    nodes={rcaGraph.nodes}
                    relationships={rcaGraph.relationships}
                    height="260px"
                  />
                </div>
              )}
            </div>

            {/* AIOps Orchestrator */}
            <div className="glass-strong p-6 rounded-3xl">
              <div className="flex items-center justify-between mb-3">
                <div className="flex items-center text-white">
                  <Bot className="mr-2 text-sky-400" size={18} />
                  <h3 className="font-semibold text-sm">AIOps Orchestrator</h3>
                </div>
                {agentStatus && (
                  <span className="px-2 py-1 rounded-full text-[11px] font-mono bg-blue-500/10 text-blue-200 border border-blue-500/40">
                    state.status: {agentStatus}
                  </span>
                )}
              </div>

              <p className="text-xs text-white/60 mb-3">
                Запускает цикл Observe → Analyze → Plan → Apply → Verify.
                По умолчанию выполняет только безопасный dry-run.
              </p>

              <button
                type="button"
                onClick={handleRunAgent}
                disabled={agentRunning}
                className="w-full glass-interactive py-2.5 rounded-xl text-white font-medium flex items-center justify-center gap-2 disabled:opacity-60"
              >
                {agentRunning ? (
                  <>
                    <span className="animate-spin w-4 h-4 border-2 border-white/40 border-t-white rounded-full" />
                    <span>Running agent...</span>
                  </>
                ) : (
                  <>
                    <Play size={16} />
                    <span>Run Agentic Remediation</span>
                  </>
                )}
              </button>

              {agentError && (
                <p className="mt-2 text-xs text-red-300">
                  Agent error: {agentError}
                </p>
              )}

              {/* Agent Timeline */}
              <div className="mt-4">
                <h4 className="text-xs font-semibold text-white mb-1">
                  Agent Timeline
                </h4>
                {agentAudit.length === 0 ? (
                  <p className="text-[11px] text-white/50">
                    Нет записей — агент ещё не запускался для этого инцидента.
                  </p>
                ) : (
                  <div className="border border-white/10 rounded-xl bg-black/40 max-h-56 overflow-auto text-xs">
                    <table className="min-w-full text-left">
                      <thead className="bg-white/5 sticky top-0">
                        <tr>
                          <th className="px-2 py-1 w-32">Время</th>
                          <th className="px-2 py-1 w-24">Шаг</th>
                          <th className="px-2 py-1 w-20">Статус</th>
                          <th className="px-2 py-1">Детали</th>
                        </tr>
                      </thead>
                      <tbody>
                        {agentAudit.map((e, idx) => (
                          <tr key={idx} className="border-t border-white/5">
                            <td className="px-2 py-1 text-[10px] text-white/60">
                              {e.timestamp}
                            </td>
                            <td className="px-2 py-1">{e.step}</td>
                            <td
                              className={`px-2 py-1 ${
                                e.status === 'ok'
                                  ? 'text-emerald-300'
                                  : 'text-red-300'
                              }`}
                            >
                              {e.status}
                            </td>
                            <td className="px-2 py-1">{e.details}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>

            {/* DevInfra Automation */}
            <div className="glass-strong p-6 rounded-3xl">
              <div className="flex items-center justify-between mb-4">
                <div className="flex items-center text-white">
                  <Zap className="mr-2 text-emerald-400" />
                  <h3 className="font-semibold">DevInfra Automation</h3>
                </div>
                <span className="px-3 py-1 rounded-full text-[11px] font-mono bg-emerald-500/15 text-emerald-300 border border-emerald-500/40">
                  {incident.remediationsuccess === true
                    ? 'AUTO‑REMEDIATED'
                    : incident.status === 'failed_change'
                    ? 'CHANGE FAILED'
                    : 'READY'}
                </span>
              </div>

              <div className="space-y-3 mb-4">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex flex-col">
                    <span className="text-[11px] uppercase tracking-wide text-white/50">
                      DevInfra model
                    </span>
                    <select
                      className="mt-1 bg-black/40 border border-white/15 rounded-xl text-xs text-white/90 px-2 py-1 focus:outline-none focus:ring-1 focus:ring-indigo-500"
                      value={devinfraModel}
                      onChange={(e) => setDevinfraModel(e.target.value)}
                      disabled={devinfraLoadingModels}
                    >
                      {devinfraModels.length === 0 && (
                        <option value={devinfraModel}>{devinfraModel}</option>
                      )}
                      {devinfraModels.map((m) => (
                        <option key={m} value={m}>
                          {m}
                        </option>
                      ))}
                    </select>
                  </div>

                  <button
                    type="button"
                    onClick={() => setDevinfraDryRun((v) => !v)}
                    className={`flex items-center gap-2 px-3 py-2 rounded-full text-[11px] font-mono border transition-colors ${
                      devinfraDryRun
                        ? 'border-yellow-400/60 bg-yellow-500/15 text-yellow-200'
                        : 'border-emerald-400/60 bg-emerald-500/15 text-emerald-200'
                    }`}
                  >
                    <span
                      className={`inline-block w-2 h-2 rounded-full ${
                        devinfraDryRun ? 'bg-yellow-300' : 'bg-emerald-300'
                      }`}
                    />
                    {devinfraDryRun ? 'DRY RUN' : 'APPLY'}
                  </button>
                </div>

                <button
                  onClick={handleGenerateDevinfraPlan}
                  disabled={devinfraPlanLoading}
                  className="w-full glass-interactive py-2.5 rounded-xl text-white font-medium flex items-center justify-center gap-2 disabled:opacity-50"
                >
                  {devinfraPlanLoading ? (
                    <>
                      <span className="animate-spin w-4 h-4 border-2 border-white/40 border-t-white rounded-full" />
                      <span>Generating plan...</span>
                    </>
                  ) : (
                    <>
                      <Bot size={16} />
                      <span>Generate DevInfra plan</span>
                    </>
                  )}
                </button>
              </div>

              {devinfraPlan && (
                <div className="mt-3">
                  <p className="text-white/60 text-xs mb-2">Proposed plan</p>
                  <pre className="text-[11px] font-mono text-emerald-300 bg-black/60 rounded-xl p-3 max-h-40 overflow-auto border border-emerald-500/30">
                    {JSON.stringify(
                      devinfraPlan.plan ?? devinfraPlan.raw ?? devinfraPlan,
                      null,
                      2,
                    )}
                  </pre>
                  <button
                    onClick={handleApplyDevinfraPlan}
                    disabled={devinfraApplyLoading}
                    className="mt-3 w-full bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-sm font-medium py-2.5 flex items-center justify-center gap-2 disabled:opacity-60"
                  >
                    {devinfraApplyLoading ? (
                      <>
                        <span className="animate-spin w-4 h-4 border-2 border-white/40 border-t-white rounded-full" />
                        <span>
                          {devinfraDryRun ? 'Validating...' : 'Applying remediation...'}
                        </span>
                      </>
                    ) : (
                      <>
                        <Play size={16} />
                        <span>
                          {devinfraDryRun ? 'Validate (dry run)' : 'Approve & Apply'}
                        </span>
                      </>
                    )}
                  </button>
                </div>
              )}

              {devinfraLastResult && (
                <div className="mt-4 border-t border-white/10 pt-3">
                  <p className="text-white/60 text-xs mb-1">Last DevInfra run</p>
                  <p className="text-white text-xs mb-1">
                    Status:{' '}
                    <span className="font-mono">
                      {devinfraLastResult.status || 'unknown'}
                    </span>
                  </p>
                  {devinfraLastResult.branch && (
                    <p className="text-white/60 text-[11px]">
                      Branch:{' '}
                      <span className="font-mono">{devinfraLastResult.branch}</span>
                    </p>
                  )}
                </div>
              )}
            </div>

            {/* Feedback */}
            <div className="glass-dark p-6 rounded-3xl border-2 border-yellow-500/30">
              <div className="flex items-center text-white mb-4">
                <AlertCircle className="mr-2 text-yellow-400" />
                <h3 className="font-semibold">Human Feedback</h3>
              </div>
              <p className="text-white/70 text-sm mb-4">Help improve AI accuracy:</p>
              <div className="space-y-3">
                <button
                  onClick={() => handleFeedback(false)}
                  className="w-full glass-interactive py-3 rounded-xl text-white font-medium flex items-center justify-center space-x-2"
                >
                  <CheckCircle size={18} />
                  <span>Correct Detection</span>
                </button>
                <button
                  onClick={() => handleFeedback(true)}
                  className="w-full bg-red-500/20 border border-red-500/50 hover:bg-red-500/30 backdrop-blur-xl py-3 rounded-xl text-white font-medium transition-all flex items-center justify-center space-x-2"
                >
                  <XCircle size={18} />
                  <span>False Positive</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

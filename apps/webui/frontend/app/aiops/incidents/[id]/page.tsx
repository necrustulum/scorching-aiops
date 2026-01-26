'use client'

import React, { useEffect, useState, useCallback } from 'react'
import { useParams } from 'next/navigation'
import { Toaster, toast } from 'react-hot-toast'
import {
  Bot,
  CheckCircle,
  XCircle,
  AlertTriangle,
  ThumbsUp,
  ThumbsDown,
  Clock,
  Zap,
  Play,
} from 'lucide-react'
import RCAGraph from '../../../components/RCAGraph'

// ✅ Strict interfaces
interface IncidentDetails {
  id: string
  type: string
  severity: string
  status: string
  description: string
  confidence: number
  timestamp: string
  remediation_playbook?: string
  remediationsuccess?: boolean
  lastchangebranch?: string
  validationerrors?: Record<string, unknown> | null
}

interface RcaGraphData {
  nodes: {
    id: string
    type?: string
    labels: string[]
    properties: Record<string, unknown>
  }[]
  relationships: {
    id: string
    type: string
    source: string
    target: string
    properties: Record<string, unknown>
  }[]
}

interface Explanation {
  explanation: string
  model: string
  docs_urls?: string[]
}

interface AgentAuditEntry {
  timestamp: string
  incident_id: string
  step: string
  status: string
  details: string
}

interface ProvidersResponse {
  providers: { name: string; models: string[] }[]
}

interface ApiErrorResponse {
  detail?: string
}

interface DevInfraResponse {
  plan?: string
  status?: string
  branch?: string
}

interface AgentRunResponse {
  state?: Record<string, unknown>
  status?: string
}

export default function IncidentDetailPage() {
  const params = useParams()
  const id = params.id as string

  const [incident, setIncident] = useState<IncidentDetails | null>(null)
  const [explanation, setExplanation] = useState<Explanation | null>(null)
  const [loading, setLoading] = useState(true)

  const [rcaGraph, setRcaGraph] = useState<RcaGraphData | null>(null)
  const [rcaLoading, setRcaLoading] = useState<boolean>(true)

  // ✅ DevInfra planned feature - backend ready, UI will be added later
  // Prefix with _ to preserve for future implementation
  const [_devinfraModels, setDevinfraModels] = useState<string[]>([])
  const [_devinfraLoadingModels, setDevinfraLoadingModels] = useState(false)

  const [_devinfraPlan, setDevinfraPlan] = useState<DevInfraResponse | null>(null)
  const [_devinfraPlanLoading, setDevinfraPlanLoading] = useState(false)
  const [_devinfraApplyLoading, setDevinfraApplyLoading] = useState(false)
  const [_devinfraDryRun, _setDevinfraDryRun] = useState(true)
  const [_devinfraLastResult, setDevinfraLastResult] = useState<string | null>(null)

  const [devinfraModel, setDevinfraModel] = useState<string>('')

  const [agentState, setAgentState] = useState<Record<string, unknown> | null>(null)
  const [agentAudit, setAgentAudit] = useState<AgentAuditEntry[]>([])
  const [agentError, setAgentError] = useState<string | null>(null)
  const [agentLoading, setAgentLoading] = useState(false)

  // ✅ Use useCallback to memoize functions used as dependencies
  const loadAgentAudit = useCallback(async () => {
    try {
      const res = await fetch(`/api/incidents/${id}/agent-audit`, { cache: 'no-store' })
      if (res.ok) {
        const data = (await res.json()) as { audit: AgentAuditEntry[] }
        setAgentAudit(data.audit || [])
      }
    } catch (err) {
      console.error('[IncidentDetail] Agent audit error:', err)
    }
  }, [id])

  const loadDevinfraModels = useCallback(async () => {
    setDevinfraLoadingModels(true)
    try {
      const res = await fetch('/api/providers', { cache: 'no-store' })
      if (res.ok) {
        const data = (await res.json()) as ProvidersResponse
        const allModels: string[] = []
        for (const provider of data.providers) {
          allModels.push(...provider.models)
        }
        setDevinfraModels(allModels)
        if (allModels.length > 0 && !devinfraModel) {
          setDevinfraModel(allModels[0])
        }
      }
    } catch (err) {
      console.error('[IncidentDetail] Providers error:', err)
    } finally {
      setDevinfraLoadingModels(false)
    }
  }, [devinfraModel])

  // ✅ Include all dependencies in useEffect
  useEffect(() => {
    void (async () => {
      try {
        const [incidentRes, rcaRes, explanationRes] = await Promise.all([
          fetch(`/api/incidents/${id}`, { cache: 'no-store' }),
          fetch(`/api/incidents/${id}/rca`, { cache: 'no-store' }),
          fetch(`/api/incidents/${id}/explanation`, { cache: 'no-store' }),
        ])

        if (incidentRes.ok) {
          setIncident((await incidentRes.json()) as IncidentDetails)
        }

        if (rcaRes.ok) {
          const rcaData = (await rcaRes.json()) as RcaGraphData
          setRcaGraph(rcaData)
        }
        setRcaLoading(false)

        if (explanationRes.ok) {
          setExplanation((await explanationRes.json()) as Explanation)
        }
      } catch (err) {
        console.error('[IncidentDetail] Fetch error:', err)
      } finally {
        setLoading(false)
      }
    })()

    void loadAgentAudit()
    void loadDevinfraModels()
  }, [id, loadAgentAudit, loadDevinfraModels])

  const handleFeedback = async (isTruePositive: boolean) => {
    try {
      const res = await fetch('/api/feedback', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          incident_id: id,
          is_true_positive: isTruePositive,
        }),
      })

      if (!res.ok) {
        const message = res.status === 0 ? 'Backend offline' : 'Failed to submit feedback'
        toast.error(message)
        return
      }

      toast.success(isTruePositive ? '✅ Marked as True Positive' : '⚠️ Marked as False Positive')
    } catch (e) {
      const message = e instanceof Error ? e.message : 'Failed to submit feedback'
      toast.error(message)
    }
  }

  // ✅ Planned DevInfra UI feature - prefix with _ to preserve
  const _handleGenerateDevinfraPlan = useCallback(async () => {
    if (!devinfraModel) {
      toast.error('Please select a model first')
      return
    }

    setDevinfraPlanLoading(true)
    setDevinfraPlan(null)
    try {
      const res = await fetch(`/api/incidents/${id}/devinfra-plan`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: devinfraModel }),
      })

      if (!res.ok) {
        const message = res.status === 0 ? 'Backend offline' : 'Failed to generate plan'
        toast.error(message)
        return
      }

      const data = (await res.json()) as DevInfraResponse
      setDevinfraPlan(data)
      toast.success('✅ DevInfra plan generated')
    } catch (e) {
      const message = e instanceof Error ? e.message : 'Failed to generate plan'
      toast.error(message)
    } finally {
      setDevinfraPlanLoading(false)
    }
  }, [id, devinfraModel])

  // ✅ Planned DevInfra UI feature - prefix with _ to preserve
  const _handleApplyDevinfraPlan = useCallback(async () => {
    setDevinfraApplyLoading(true)
    setDevinfraLastResult(null)
    try {
      const res = await fetch(`/api/incidents/${id}/devinfra-apply`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ dry_run: _devinfraDryRun }),
      })

      if (!res.ok) {
        const message = res.status === 0 ? 'Backend offline' : 'Failed to apply changes'
        toast.error(message)
        return
      }

      const data = (await res.json()) as DevInfraResponse
      setDevinfraLastResult(data.status || 'Applied')
      toast.success(_devinfraDryRun ? '✅ Dry-run validation passed' : '✅ Changes applied')
    } catch (e) {
      const message = e instanceof Error ? e.message : 'Failed to apply changes'
      toast.error(message)
    } finally {
      setDevinfraApplyLoading(false)
    }
  }, [id, _devinfraDryRun])

  // ✅ Include loadAgentAudit in dependencies
  const handleRunAgent = useCallback(async () => {
    setAgentLoading(true)
    setAgentError(null)

    try {
      const res = await fetch('/api/aiops/incidents/run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ incident_id: id }),
      })

      if (!res.ok) {
        const errData = (await res.json()) as ApiErrorResponse
        const message = errData.detail || 'Failed to run agent'
        setAgentError(message)
        toast.error(message)
        return
      }

      const result = (await res.json()) as AgentRunResponse
      setAgentState(result.state || null)
      toast.success('✅ Agent completed')
      await loadAgentAudit()
    } catch (e) {
      const message = e instanceof Error ? e.message : 'Failed to run agent'
      setAgentError(message)
      toast.error(message)
    } finally {
      setAgentLoading(false)
    }
  }, [id, loadAgentAudit])

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <div className="text-center">
          <div className="mb-4 inline-block h-12 w-12 animate-spin rounded-full border-4 border-blue-500 border-t-transparent" />
          <p className="text-slate-400">Loading incident analysis...</p>
        </div>
      </div>
    )
  }

  if (!incident) {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <div className="text-center">
          <XCircle className="mx-auto mb-4 h-16 w-16 text-red-500" />
          <p className="text-xl text-slate-300">Incident not found</p>
        </div>
      </div>
    )
  }

  const severityColor =
    {
      critical: 'bg-red-500/20 border-red-500/50 text-red-400',
      high: 'bg-orange-500/20 border-orange-500/50 text-orange-400',
      medium: 'bg-yellow-500/20 border-yellow-500/50 text-yellow-400',
      low: 'bg-blue-500/20 border-blue-500/50 text-blue-400',
    }[incident.severity] || 'bg-slate-500/20 border-slate-500/50 text-slate-400'

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-900 via-slate-800 to-slate-900 p-6">
      <Toaster position="top-right" />

      <div className="mx-auto max-w-7xl space-y-6">
        {/* Header */}
        <div className="glass-card rounded-28 p-6">
          <div className="mb-4 flex items-center justify-between">
            <h1 className="text-3xl font-bold text-white">{incident.id}</h1>
            <div className="flex gap-3">
              <button
                onClick={() => handleFeedback(true)}
                className="glass-interactive flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-medium text-green-400 transition hover:text-green-300"
              >
                <ThumbsUp className="h-4 w-4" />
                True Positive
              </button>
              <button
                onClick={() => handleFeedback(false)}
                className="glass-interactive flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-medium text-red-400 transition hover:text-red-300"
              >
                <ThumbsDown className="h-4 w-4" />
                False Positive
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
            <div className="rounded-xl border border-slate-700 bg-slate-800/50 p-4">
              <p className="mb-2 text-sm text-slate-400">Type</p>
              <p className="text-lg font-semibold text-white">{incident.type}</p>
            </div>

            <div className="rounded-xl border border-slate-700 bg-slate-800/50 p-4">
              <p className="mb-2 text-sm text-slate-400">Status</p>
              <span
                className={`inline-flex items-center gap-2 rounded-lg px-3 py-1 text-sm font-medium ${severityColor}`}
              >
                {incident.status === 'open' && <AlertTriangle className="h-4 w-4" />}
                {incident.status === 'resolved' && <CheckCircle className="h-4 w-4" />}
                {incident.status}
              </span>
            </div>

            <div className="rounded-xl border border-slate-700 bg-slate-800/50 p-4">
              <p className="mb-2 text-sm text-slate-400">Remediation status</p>
              {incident.remediationsuccess === true && (
                <>
                  <CheckCircle className="inline h-5 w-5 text-green-400" />
                  <span className="ml-2 text-white">Success</span>
                </>
              )}
              {incident.remediationsuccess === false && (
                <>
                  <XCircle className="inline h-5 w-5 text-red-400" />
                  <span className="ml-2 text-white">Failed</span>
                </>
              )}
              {incident.remediationsuccess === null && (
                <span className="text-slate-400">Not attempted</span>
              )}
            </div>
          </div>

          <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-2">
            <div className="rounded-xl border border-slate-700 bg-slate-800/50 p-4">
              <p className="mb-2 text-sm text-slate-400">Confidence</p>
              <p className="text-2xl font-bold text-white">
                {(incident.confidence * 100).toFixed(0)}%
              </p>
            </div>

            <div className="rounded-xl border border-slate-700 bg-slate-800/50 p-4">
              <p className="mb-2 text-sm text-slate-400">Remediation</p>
              <p className="font-mono text-sm text-white">
                {incident.remediation_playbook || 'None'}
              </p>
            </div>
          </div>

          <div className="mt-4 rounded-xl border border-slate-700 bg-slate-800/50 p-4">
            <p className="mb-2 text-sm text-slate-400">Description</p>
            <p className="text-white">{incident.description}</p>
          </div>

          {incident.lastchangebranch && (
            <div className="mt-4 rounded-xl border border-slate-700 bg-slate-800/50 p-4">
              <p className="mb-2 text-sm text-slate-400">Last change branch</p>
              <p className="font-mono text-sm text-white">{incident.lastchangebranch}</p>
            </div>
          )}

          {incident.validationerrors && (
            <div className="mt-4 rounded-xl border border-red-700 bg-red-900/20 p-4">
              <p className="mb-2 text-sm text-red-400">Validation errors</p>
              <pre className="overflow-auto text-xs text-red-300">
                {JSON.stringify(incident.validationerrors, null, 2)}
              </pre>
            </div>
          )}
        </div>

        {/* RCA Graph */}
        <div className="glass-card rounded-28 p-6">
          <h2 className="mb-4 text-2xl font-bold text-white">
            Causal dependency analysis from Neo4j
          </h2>
          {rcaLoading ? (
            <div className="flex min-h-[400px] items-center justify-center">
              <p className="text-slate-400">Building RCA graph...</p>
            </div>
          ) : rcaGraph && rcaGraph.nodes.length > 0 ? (
            <RCAGraph data={rcaGraph} />
          ) : (
            <div className="rounded-xl border border-slate-700 bg-slate-800/50 p-8 text-center">
              <p className="text-slate-400">
                No RCA graph available for this incident.
                <br />
                Knowledge graph may still be building.
              </p>
            </div>
          )}
        </div>

        {/* AI Explanation */}
        {explanation && (
          <div className="glass-card rounded-28 p-6">
            <div className="mb-4 flex items-center gap-3">
              <Bot className="h-6 w-6 text-purple-400" />
              <h2 className="text-2xl font-bold text-white">AI Explanation</h2>
            </div>
            <div className="rounded-xl border border-slate-700 bg-slate-800/50 p-4">
              <p className="mb-3 text-white">{explanation.explanation}</p>
              <p className="text-sm text-slate-400">Model: {explanation.model}</p>
            </div>
          </div>
        )}

        {/* Agent Controls */}
        <div className="glass-card rounded-28 p-6">
          <div className="mb-4 flex items-center justify-between">
            <div className="flex items-center gap-3">
              <Zap className="h-6 w-6 text-yellow-400" />
              <h2 className="text-2xl font-bold text-white">AIOps Agent</h2>
            </div>
            <button
              onClick={handleRunAgent}
              disabled={agentLoading}
              className="glass-interactive flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-medium text-white transition disabled:opacity-50"
            >
              <Play className="h-4 w-4" />
              {agentLoading ? 'Running...' : 'Run Agent'}
            </button>
          </div>

          {agentError && (
            <div className="mb-4 rounded-xl border border-red-700 bg-red-900/20 p-4">
              <p className="text-red-400">{agentError}</p>
            </div>
          )}

          {agentState && (
            <div className="mb-4 rounded-xl border border-slate-700 bg-slate-800/50 p-4">
              <p className="mb-2 text-sm text-slate-400">Agent State:</p>
              <pre className="overflow-auto text-xs text-slate-300">
                {JSON.stringify(agentState, null, 2)}
              </pre>
            </div>
          )}

          {agentAudit.length > 0 && (
            <div className="space-y-2">
              {agentAudit.map((entry, idx) => (
                <div
                  key={idx}
                  className="flex items-start gap-3 rounded-xl border border-slate-700 bg-slate-800/50 p-3"
                >
                  <Clock className="mt-1 h-4 w-4 flex-shrink-0 text-slate-400" />
                  <div className="flex-1">
                    <div className="mb-1 flex items-center justify-between">
                      <span className="text-xs text-slate-400">
                        {new Date(entry.timestamp).toLocaleString()}
                      </span>
                      <span className="rounded bg-blue-500/20 px-2 py-0.5 text-xs font-medium text-blue-400">
                        {entry.step}
                      </span>
                    </div>
                    <p className="text-sm text-white">{entry.details}</p>
                    <span
                      className={`mt-1 inline-block text-xs ${
                        entry.status === 'ok' ? 'text-green-400' : 'text-red-400'
                      }`}
                    >
                      {entry.status}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

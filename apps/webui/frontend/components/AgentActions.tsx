'use client'

import React, { useState } from 'react'
import { Play, Loader2, CheckCircle, XCircle } from 'lucide-react'
import { toast } from 'react-hot-toast'

interface AgentActionsProps {
  incidentId: string
  onComplete?: () => void
}

interface AgentRunResponse {
  success: boolean
  state?: Record<string, unknown>
  error?: string
}

interface ApiErrorResponse {
  detail?: string
}

export default function AgentActions({ incidentId, onComplete }: AgentActionsProps) {
  const [running, setRunning] = useState(false)
  const [result, setResult] = useState<AgentRunResponse | null>(null)

  const handleRun = async () => {
    setRunning(true)
    setResult(null)
    const toastId = toast.loading('Running AIOps agent...')

    try {
      const res = await fetch('/api/aiops/incidents/run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          incident_id: incidentId,
          max_attempts: 2,
          auto_apply: false,
        }),
      })

      const data = (await res.json()) as AgentRunResponse | ApiErrorResponse

      if (!res.ok) {
        throw new Error((data as ApiErrorResponse).detail || 'Agent run failed')
      }

      const agentResult = data as AgentRunResponse
      setResult(agentResult)
      toast.success(
        agentResult.success ? 'Agent completed successfully' : 'Agent completed with errors',
        {
          id: toastId,
        }
      )

      onComplete?.()
    } catch (e) {
      const message = e instanceof Error ? e.message : 'Agent execution error'
      console.error(e)
      setResult({ success: false, error: message })
      toast.error(`Agent error: ${message}`, { id: toastId })
    } finally {
      setRunning(false)
    }
  }

  return (
    <div className="space-y-4">
      <button
        onClick={() => void handleRun()}
        disabled={running}
        className="flex w-full items-center justify-center gap-2 rounded-lg bg-indigo-600 px-4 py-3 font-medium text-white transition hover:bg-indigo-700 disabled:opacity-50"
      >
        {running ? (
          <>
            <Loader2 size={16} className="animate-spin" />
            Running Agent...
          </>
        ) : (
          <>
            <Play size={16} />
            Run AIOps Agent
          </>
        )}
      </button>

      {result && (
        <div
          className={`rounded-lg border p-4 ${
            result.success
              ? 'border-emerald-500/20 bg-emerald-500/10'
              : 'border-red-500/20 bg-red-500/10'
          }`}
        >
          <div className="mb-2 flex items-center gap-2">
            {result.success ? (
              <>
                <CheckCircle size={16} className="text-emerald-400" />
                <span className="text-sm font-semibold text-emerald-300">Agent Completed</span>
              </>
            ) : (
              <>
                <XCircle size={16} className="text-red-400" />
                <span className="text-sm font-semibold text-red-300">Agent Failed</span>
              </>
            )}
          </div>

          {result.error && <p className="mt-2 text-xs text-white/70">{result.error}</p>}

          {result.state && Object.keys(result.state).length > 0 && (
            <details className="mt-3">
              <summary className="cursor-pointer text-xs text-white/60 hover:text-white/80">
                View State
              </summary>
              <pre className="mt-2 max-h-40 overflow-auto rounded bg-black/40 p-2 font-mono text-[10px] text-white/70">
                {JSON.stringify(result.state, null, 2)}
              </pre>
            </details>
          )}
        </div>
      )}
    </div>
  )
}

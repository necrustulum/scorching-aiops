'use client'

import React, { useEffect, useState, useCallback } from 'react'
import {
  Download,
  Trash2,
  RefreshCw,
  Server,
  Loader2,
  AlertCircle,
  CheckCircle2,
  Copy,
} from 'lucide-react'
import { toast } from 'react-hot-toast'

// ✅ Strict interfaces instead of any
interface VllmPod {
  name: string
  phase: string
}

interface VllmStatus {
  namespace: string
  deployment: string
  service: string
  pods: VllmPod[]
  models: string[]
}

interface VllmModelInfo {
  name: string
  size?: string
  loaded: boolean
}

// Exponential backoff with jitter
function calculateBackoffDelay(attempt: number): number {
  const baseDelay = 1000
  const maxDelay = 15000
  const exponential = Math.min(baseDelay * Math.pow(2, attempt), maxDelay)
  const jitter = exponential * (0.8 + Math.random() * 0.4)
  return Math.round(jitter)
}

// ✅ Generic retry wrapper with proper typing
async function fetchWithRetry<T>(
  url: string,
  options: RequestInit & { maxRetries?: number } = {}
): Promise<T> {
  const maxRetries = options.maxRetries || 3
  const requestOptions = { ...options }
  delete (requestOptions as Record<string, unknown>).maxRetries

  for (let attempt = 0; attempt < maxRetries; attempt++) {
    try {
      const res = await fetch(url, { ...requestOptions, cache: 'no-store' })

      if (!res.ok) {
        if ((res.status >= 500 || res.status === 429) && attempt < maxRetries - 1) {
          const delay = calculateBackoffDelay(attempt)
          await new Promise(resolve => setTimeout(resolve, delay))
          continue
        }
        throw new Error(`HTTP ${res.status}`)
      }

      return (await res.json()) as T
    } catch (err) {
      if (attempt === maxRetries - 1) throw err
      const delay = calculateBackoffDelay(attempt)
      await new Promise(resolve => setTimeout(resolve, delay))
    }
  }
  throw new Error('Max retries exceeded')
}

export default function VllmRuntimeCard() {
  const [status, setStatus] = useState<VllmStatus | null>(null)
  // ✅ Prefix with _ to keep for future loading indicator feature
  const [_loadingStatus, setLoadingStatus] = useState(false)
  const [installing, setInstalling] = useState(false)
  const [models, setModels] = useState<VllmModelInfo[]>([])
  const [loadingModels, setLoadingModels] = useState(false)
  const [pullInput, setPullInput] = useState('')
  const [pulling, setPulling] = useState(false)
  const [copiedModel, setCopiedModel] = useState<string | null>(null)

  // ✅ Fetch status with retry and strict typing
  const fetchStatus = useCallback(async () => {
    setLoadingStatus(true)
    try {
      const data = await fetchWithRetry<Partial<VllmStatus>>('/api/admin/vllm/status', {
        maxRetries: 3,
      })

      setStatus({
        namespace: data.namespace ?? 'absent',
        deployment: data.deployment ?? 'absent',
        service: data.service ?? 'absent',
        pods: Array.isArray(data.pods) ? data.pods : [],
        models: Array.isArray(data.models) ? data.models : [],
      })
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unknown error'
      console.error('[vLLM] Status fetch error:', err)
      toast.error(`Failed to load vLLM status: ${message}`, { duration: 3000 })
    } finally {
      setLoadingStatus(false)
    }
  }, [])

  // ✅ Fetch models with retry and type narrowing
  const fetchModels = useCallback(async () => {
    setLoadingModels(true)
    try {
      const data = await fetchWithRetry<{
        models: Array<string | { name?: string; id?: string; loaded?: boolean; size?: string }>
      }>('/api/vllm/models', { maxRetries: 3 })

      const list: VllmModelInfo[] = Array.isArray(data.models)
        ? data.models.map(m => {
            if (typeof m === 'string') {
              return { name: m, loaded: true }
            }

            return {
              name: m.name ?? m.id ?? 'unknown',
              loaded: m.loaded ?? true,
              size: m.size,
            }
          })
        : []

      setModels(list)
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unknown error'
      console.error('[vLLM] Models fetch error:', err)
      toast.error(`Failed to load vLLM models: ${message}`, { duration: 3000 })
    } finally {
      setLoadingModels(false)
    }
  }, [])

  // Initial load
  useEffect(() => {
    void fetchStatus()
    void fetchModels()

    const interval = setInterval(() => {
      void fetchStatus()
      void fetchModels()
    }, 30000)

    return () => clearInterval(interval)
  }, [fetchStatus, fetchModels])

  // ✅ Install/repair vLLM with proper error handling
  const handleInstall = async () => {
    setInstalling(true)
    const toastId = toast.loading('Installing / repairing vLLM runtime...')

    try {
      await fetchWithRetry('/api/admin/vllm/install', {
        method: 'POST',
        maxRetries: 3,
      })
      toast.success('✅ vLLM runtime installed / repaired', { id: toastId })
      await fetchStatus()
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unknown error'
      console.error('[vLLM] Install error:', err)
      toast.error(`Failed to install vLLM: ${message}`, { id: toastId })
    } finally {
      setInstalling(false)
    }
  }

  // ✅ Uninstall vLLM
  const handleUninstall = async () => {
    if (!confirm('Delete vLLM runtime from cluster? (PVC with models will be preserved)')) {
      return
    }

    const toastId = toast.loading('Deleting vLLM runtime from cluster...')
    try {
      await fetchWithRetry('/api/admin/vllm/uninstall', {
        method: 'DELETE',
        maxRetries: 3,
      })
      toast.success('✅ vLLM runtime deleted (PVC with models preserved)', { id: toastId })
      await fetchStatus()
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unknown error'
      console.error('[vLLM] Uninstall error:', err)
      toast.error(`Failed to delete vLLM: ${message}`, { id: toastId })
    }
  }

  // ✅ Pull model with retry
  const handlePull = async () => {
    if (!pullInput.trim()) return

    setPulling(true)
    const toastId = toast.loading('Starting model download job...')

    try {
      await fetchWithRetry('/api/vllm/models', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: pullInput.trim() }),
        maxRetries: 3,
      })
      toast.success('✅ Pull job submitted. vLLM will load model when ready.', { id: toastId })
      setPullInput('')
      await fetchModels()
      await fetchStatus()
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unknown error'
      console.error('[vLLM] Pull error:', err)
      toast.error(`Failed to pull model: ${message}`, { id: toastId })
    } finally {
      setPulling(false)
    }
  }

  // ✅ Delete model with retry
  const handleDeleteModel = async (name: string) => {
    const toastId = toast.loading(`Deleting model ${name}...`)

    try {
      await fetchWithRetry(`/api/vllm/models?model=${encodeURIComponent(name)}`, {
        method: 'DELETE',
        maxRetries: 3,
      })
      toast.success('✅ Delete job submitted', { id: toastId })
      await fetchModels()
      await fetchStatus()
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unknown error'
      console.error('[vLLM] Delete error:', err)
      toast.error(`Failed to delete model: ${message}`, { id: toastId })
    }
  }

  // Copy model name to clipboard
  const copyToClipboard = (text: string) => {
    navigator.clipboard.writeText(text)
    setCopiedModel(text)
    toast.success('Copied to clipboard!', { duration: 1500 })
    setTimeout(() => setCopiedModel(null), 1500)
  }

  // Determine status color
  const ready =
    status &&
    status.namespace === 'present' &&
    status.service === 'present' &&
    typeof status.deployment === 'string' &&
    status.deployment.toLowerCase().includes('ready')

  const statusColor = ready
    ? 'bg-green-500/20 border-green-500/50 text-green-400'
    : 'bg-amber-500/20 border-amber-500/50 text-amber-400'

  return (
    <div className="glass-card rounded-28 p-6">
      <div className="mb-6 flex items-center justify-between">
        <div>
          <h3 className="text-2xl font-bold text-white">vLLM Runtime (GPU)</h3>
          <p className="text-sm text-slate-400">
            Production-grade LLM serving via vLLM Helm deployment
          </p>
        </div>
        <div className={`flex items-center gap-2 rounded-lg px-3 py-1.5 ${statusColor}`}>
          {ready ? <CheckCircle2 className="h-4 w-4" /> : <AlertCircle className="h-4 w-4" />}
          <span className="text-sm font-medium">{ready ? '✅ READY' : '⚠️ NOT READY'}</span>
        </div>
      </div>

      {/* Control buttons */}
      <div className="mb-6 flex gap-3">
        <button
          onClick={handleInstall}
          disabled={installing}
          className="glass-interactive flex items-center gap-2 rounded-xl px-4 py-2 text-sm font-medium text-white transition disabled:opacity-50"
        >
          {installing ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <Download className="h-4 w-4" />
          )}
          {installing ? 'Installing...' : 'Install / Repair'}
        </button>

        <button
          onClick={handleUninstall}
          className="flex items-center gap-2 rounded-xl border border-red-500/50 bg-red-500/10 px-4 py-2 text-sm font-medium text-red-400 transition hover:bg-red-500/20"
        >
          <Trash2 className="h-4 w-4" />
          Delete Runtime
        </button>
      </div>

      {/* Main content grid */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        {/* Left: Status + Pull Model */}
        <div className="space-y-6">
          {/* Status Grid */}
          <div className="rounded-xl border border-slate-700 bg-slate-800/50 p-4">
            <div className="mb-3 flex items-center gap-2">
              <Server className="h-5 w-5 text-blue-400" />
              <h4 className="font-semibold text-white">📊 Status</h4>
            </div>
            <div className="space-y-2 text-sm">
              <div className="flex justify-between">
                <span className="text-slate-400">Namespace:</span>
                <span className="font-mono text-white">{status?.namespace || 'unknown'}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">Deployment:</span>
                <span className="font-mono text-white">{status?.deployment || 'absent'}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">Service:</span>
                <span className="font-mono text-white">{status?.service || 'absent'}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">Pods:</span>
                <span className="font-mono text-white">
                  {status?.pods?.length || 0}
                  {status?.pods?.length ? ` (${status.pods.map(p => p.phase).join(', ')})` : ''}
                </span>
              </div>
            </div>
          </div>

          {/* Pull Model Form */}
          <div className="rounded-xl border border-slate-700 bg-slate-800/50 p-4">
            <h4 className="mb-3 font-semibold text-white">Pull New Model</h4>
            <input
              type="text"
              value={pullInput}
              onChange={e => setPullInput(e.target.value)}
              onKeyPress={e => e.key === 'Enter' && handlePull()}
              placeholder="e.g., meta-llama/Meta-Llama-3-8B-Instruct"
              className="mb-2 w-full rounded-lg border border-slate-600 bg-slate-800 px-4 py-2 text-sm text-white placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
            <button
              onClick={handlePull}
              disabled={pulling || !pullInput.trim()}
              className="w-full rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white transition hover:bg-blue-700 disabled:opacity-50"
            >
              {pulling ? (
                <Loader2 className="mx-auto h-4 w-4 animate-spin" />
              ) : (
                <Download className="mx-auto h-4 w-4" />
              )}
              {pulling ? 'Submitting...' : 'Pull Model'}
            </button>
            <p className="mt-2 text-xs text-slate-500">
              Models stored on dedicated PVC, loaded on-demand (Helm production setup)
            </p>
          </div>
        </div>

        {/* Right: Installed Models */}
        <div className="rounded-xl border border-slate-700 bg-slate-800/50 p-4">
          <div className="mb-3 flex items-center justify-between">
            <h4 className="font-semibold text-white">Installed Models</h4>
            <button
              onClick={() => void fetchModels()}
              className="rounded p-1 text-slate-400 transition hover:bg-slate-700 hover:text-slate-200"
              title="Refresh models"
            >
              <RefreshCw className="h-4 w-4" />
            </button>
          </div>

          {loadingModels ? (
            <div className="flex items-center justify-center py-8">
              <Loader2 className="h-6 w-6 animate-spin text-blue-400" />
            </div>
          ) : models.length === 0 ? (
            <p className="py-8 text-center text-sm text-slate-500">
              No models yet. Use pull form to download one.
            </p>
          ) : (
            <div className="space-y-2">
              {models.map(m => (
                <div
                  key={m.name}
                  className="group flex items-center justify-between rounded-lg border border-slate-700 bg-slate-900/50 p-3 transition hover:border-slate-600"
                >
                  <div className="flex items-center gap-3">
                    {m.loaded ? (
                      <CheckCircle2 className="h-4 w-4 text-green-400" />
                    ) : (
                      <Loader2 className="h-4 w-4 animate-spin text-yellow-400" />
                    )}
                    <div>
                      <p className="text-sm font-medium text-white">{m.name}</p>
                      <p className="text-xs text-slate-500">
                        Served via OpenAI-compatible /v1/chat/completions
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-1">
                    <button
                      onClick={() => copyToClipboard(m.name)}
                      className="rounded p-1 text-slate-400 transition hover:bg-slate-700 hover:text-slate-200"
                      title="Copy model name"
                    >
                      {copiedModel === m.name ? (
                        <CheckCircle2 className="h-4 w-4 text-green-400" />
                      ) : (
                        <Copy className="h-4 w-4" />
                      )}
                    </button>
                    <button
                      onClick={() => handleDeleteModel(m.name)}
                      className="rounded p-1 text-slate-400 transition hover:bg-red-500/20 hover:text-red-400"
                      title="Delete model"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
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

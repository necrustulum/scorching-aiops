'use client'

import React, { useState, useEffect, useCallback } from 'react'
import Editor from '@monaco-editor/react'
import {
  Check,
  Loader2,
  AlertCircle,
  GitCommit,
  Shield,
  ChevronDown,
  ChevronUp,
} from 'lucide-react'
import { toast } from 'react-hot-toast'

// ✅ УДАЛЕНО: import * as YAML from 'yaml' (библиотека не установлена)
// Вместо этого используем простую валидацию

interface GitOpsDiffViewerProps {
  oldManifest: string
  newManifest: string
  onCommit?: (branch: string, message: string) => Promise<void>
  onCancel?: () => void
}

interface DiffSummary {
  diff: string
  changes: {
    additions: number
    deletions: number
    modifications: number
  }
  summary: string
}

interface ValidationResult {
  isValid: boolean
  errors: string[]
}

// ✅ Простая YAML validation без библиотеки
function validateYAML(manifest: string): ValidationResult {
  try {
    // Базовая проверка синтаксиса YAML
    if (!manifest.trim()) {
      return { isValid: false, errors: ['Empty manifest'] }
    }

    // Проверка основных ошибок YAML
    const lines = manifest.split('\n')
    const errors: string[] = []

    lines.forEach((line, index) => {
      // Проверка табуляции
      if (line.includes('\t')) {
        errors.push(`Line ${index + 1}: Tabs not allowed in YAML`)
      }
    })

    return { isValid: errors.length === 0, errors }
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Invalid YAML syntax'
    return {
      isValid: false,
      errors: [message],
    }
  }
}

async function fetchWithRetry(
  url: string,
  options: RequestInit & { maxRetries?: number } = {}
): Promise<Response> {
  const maxRetries = options.maxRetries || 3
  const requestOptions = { ...options }
  delete (requestOptions as { maxRetries?: number }).maxRetries

  for (let attempt = 0; attempt < maxRetries; attempt++) {
    try {
      const response = await fetch(url, { ...requestOptions })

      if (response.ok) {
        return response
      }

      if (response.status >= 500 || response.status === 429) {
        if (attempt < maxRetries - 1) {
          const delay = Math.min(1000 * Math.pow(2, attempt), 10000)
          const jitter = delay * (0.8 + Math.random() * 0.4)
          await new Promise(resolve => setTimeout(resolve, jitter))
          continue
        }
      }

      throw new Error(`HTTP ${response.status}: ${response.statusText}`)
    } catch (err) {
      if (attempt === maxRetries - 1) throw err

      const delay = Math.min(1000 * Math.pow(2, attempt), 10000)
      const jitter = delay * (0.8 + Math.random() * 0.4)
      await new Promise(resolve => setTimeout(resolve, jitter))
    }
  }

  throw new Error('Max retries exceeded')
}

export function GitOpsDiffViewer({
  oldManifest,
  newManifest,
  onCommit,
  onCancel,
}: GitOpsDiffViewerProps) {
  const [diffSummary, setDiffSummary] = useState<DiffSummary | null>(null)
  const [loading, setLoading] = useState(false)
  const [committing, setCommitting] = useState(false)
  const [branch, setBranch] = useState('main')
  const [commitMessage, setCommitMessage] = useState('')
  const [dryRun, setDryRun] = useState(true)
  const [expandedDetails, setExpandedDetails] = useState(false)

  const [oldValidation, setOldValidation] = useState<ValidationResult>({
    isValid: true,
    errors: [],
  })
  const [newValidation, setNewValidation] = useState<ValidationResult>({
    isValid: true,
    errors: [],
  })

  // ✅ ИСПРАВЛЕНО: useCallback для generateDiff
  const generateDiff = useCallback(async () => {
    setLoading(true)

    try {
      const oldVal = validateYAML(oldManifest)
      const newVal = validateYAML(newManifest)

      setOldValidation(oldVal)
      setNewValidation(newVal)

      if (!oldVal.isValid || !newVal.isValid) {
        toast.error('❌ YAML validation failed')
        return
      }

      const res = await fetchWithRetry('http://localhost:8000/api/gitops/diff', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          old_manifest: oldManifest,
          new_manifest: newManifest,
          context_lines: 3,
        }),
        maxRetries: 3,
      })

      if (!res.ok) {
        const errorData = await res.json().catch(() => ({}))
        throw new Error(errorData.detail || `Failed to generate diff (${res.status})`)
      }

      const data: DiffSummary = await res.json()
      setDiffSummary(data)
      toast.success('✅ Diff generated successfully', { duration: 2000 })
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Unknown error'
      console.error('Diff generation error:', err)
      toast.error(`Failed to generate diff: ${message}`)
    } finally {
      setLoading(false)
    }
  }, [oldManifest, newManifest])

  useEffect(() => {
    generateDiff()
  }, [generateDiff])

  const handleCommit = async () => {
    if (!commitMessage.trim()) {
      toast.error('❌ Commit message is required')
      return
    }

    setCommitting(true)

    try {
      const res = await fetchWithRetry('http://localhost:8000/api/gitops/commit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          branch,
          message: commitMessage,
          manifest: newManifest,
          path: 'apps/generated/deployment.yaml',
          dry_run: dryRun,
        }),
        maxRetries: 3,
      })

      if (!res.ok) {
        const errorData = await res.json().catch(() => ({}))
        throw new Error(errorData.detail || `Failed to commit (${res.status})`)
      }

      if (dryRun) {
        toast.success('✅ Dry run successful! Changes validated.', { duration: 3000 })
      } else {
        toast.success(`✅ Committed to ${branch}!`, {
          duration: 5000,
          icon: '🚀',
        })

        if (onCommit) {
          await onCommit(branch, commitMessage)
        }
      }

      if (!dryRun) {
        setCommitMessage('')
      }
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Unknown error'
      console.error('Commit error:', err)
      toast.error(`Failed to commit: ${message}`)
    } finally {
      setCommitting(false)
    }
  }

  return (
    <div className="space-y-6 rounded-lg bg-slate-950 p-6 text-slate-50">
      <div className="space-y-2">
        <div className="flex items-center gap-3">
          <GitCommit className="h-6 w-6 text-cyan-400" />
          <h2 className="text-2xl font-bold">GitOps Diff Viewer</h2>
        </div>
        <p className="text-slate-400">Review changes before committing to Git</p>
      </div>

      {(!oldValidation.isValid || !newValidation.isValid) && (
        <div className="space-y-2 rounded-lg border border-red-500/50 bg-red-500/20 p-4">
          <div className="flex items-center gap-2">
            <AlertCircle className="h-5 w-5 text-red-400" />
            <span className="font-bold text-red-300">YAML Validation Failed</span>
          </div>
          {!oldValidation.isValid && (
            <div className="text-sm text-red-300">
              Old manifest: {oldValidation.errors.join(', ')}
            </div>
          )}
          {!newValidation.isValid && (
            <div className="text-sm text-red-300">
              New manifest: {newValidation.errors.join(', ')}
            </div>
          )}
        </div>
      )}

      {diffSummary && (
        <div className="grid grid-cols-4 gap-4">
          <div className="rounded-lg border border-green-500/50 bg-green-500/20 p-3 text-center">
            <div className="text-2xl font-bold text-green-400">
              +{diffSummary.changes.additions}
            </div>
            <div className="text-xs text-green-300">additions</div>
          </div>
          <div className="rounded-lg border border-red-500/50 bg-red-500/20 p-3 text-center">
            <div className="text-2xl font-bold text-red-400">-{diffSummary.changes.deletions}</div>
            <div className="text-xs text-red-300">deletions</div>
          </div>
          <div className="rounded-lg border border-yellow-500/50 bg-yellow-500/20 p-3 text-center">
            <div className="text-2xl font-bold text-yellow-400">
              ~{diffSummary.changes.modifications}
            </div>
            <div className="text-xs text-yellow-300">modifications</div>
          </div>
          <div className="rounded-lg border border-slate-600/50 bg-slate-700/50 p-3 text-center">
            <div className="text-sm font-bold text-slate-200">{diffSummary.summary}</div>
            <div className="text-xs text-slate-400">summary</div>
          </div>
        </div>
      )}

      <div className="overflow-hidden rounded-lg border border-slate-700">
        {loading ? (
          <div className="flex h-96 items-center justify-center bg-slate-900">
            <div className="flex flex-col items-center gap-2">
              <Loader2 className="h-8 w-8 animate-spin text-blue-400" />
              <span className="text-slate-400">Generating diff...</span>
            </div>
          </div>
        ) : diffSummary ? (
          <Editor
            height="400px"
            defaultLanguage="diff"
            value={diffSummary.diff}
            options={{
              readOnly: true,
              minimap: { enabled: false },
              wordWrap: 'on',
            }}
            theme="vs-dark"
          />
        ) : (
          <div className="flex h-96 items-center justify-center bg-slate-900">
            <span className="text-slate-400">No changes detected</span>
          </div>
        )}
      </div>

      <div className="space-y-4 rounded-lg border border-slate-700 bg-slate-900 p-4">
        <div className="grid grid-cols-2 gap-4">
          <div>
            <label className="mb-2 block text-sm font-medium text-slate-300">Target Branch</label>
            <select
              value={branch}
              onChange={e => setBranch(e.target.value)}
              className="w-full rounded-lg border border-slate-600 bg-slate-800 px-3 py-2 text-sm text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
            >
              <option value="main">main</option>
              <option value="develop">develop</option>
              <option value="staging">staging</option>
            </select>
          </div>

          <div className="flex items-end">
            <label className="flex cursor-pointer items-center gap-3">
              <input
                type="checkbox"
                checked={dryRun}
                onChange={e => setDryRun(e.target.checked)}
                className="h-4 w-4 rounded text-blue-600 focus:ring-2 focus:ring-blue-500"
              />
              <span className="text-sm font-medium text-slate-300">Dry Run (Validate Only)</span>
              <Shield className="h-4 w-4 text-cyan-400" />
            </label>
          </div>
        </div>

        <div>
          <label className="mb-2 block text-sm font-medium text-slate-300">Commit Message</label>
          <textarea
            value={commitMessage}
            onChange={e => setCommitMessage(e.target.value)}
            placeholder="e.g., feat: scale deployment to 3 replicas"
            rows={3}
            className="w-full resize-none rounded-lg border border-slate-600 bg-slate-800 px-3 py-2 text-sm text-white placeholder-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-500"
          />
        </div>

        <div className="rounded bg-slate-800/50 p-3">
          <button
            onClick={() => setExpandedDetails(!expandedDetails)}
            className="flex w-full items-center justify-between text-sm text-slate-300 hover:text-slate-100"
          >
            <span className="font-medium">Impact Preview</span>
            {expandedDetails ? (
              <ChevronUp className="h-4 w-4" />
            ) : (
              <ChevronDown className="h-4 w-4" />
            )}
          </button>

          {expandedDetails && (
            <div className="mt-2 space-y-1 border-t border-slate-700 pt-2 text-xs text-slate-400">
              <div>
                {dryRun
                  ? '✓ Changes will be validated only'
                  : `→ Changes will be committed to ${branch}`}
              </div>
              <div>→ Auto-deploy after commit</div>
              <div>→ Monitored by AIOps system</div>
            </div>
          )}
        </div>

        <div className="flex gap-3 border-t border-slate-700 pt-2">
          <button
            onClick={onCancel}
            className="flex-1 rounded-lg bg-slate-700 px-4 py-2 font-medium text-white transition hover:bg-slate-600"
          >
            ✕ Cancel
          </button>

          <button
            onClick={handleCommit}
            disabled={committing || loading}
            className={`flex flex-1 items-center justify-center gap-2 rounded-lg px-4 py-2 font-medium transition ${
              committing || loading
                ? 'cursor-not-allowed bg-slate-600 text-slate-300'
                : 'bg-blue-600 text-white hover:bg-blue-700'
            }`}
          >
            {committing ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                {dryRun ? 'Validating...' : 'Committing...'}
              </>
            ) : (
              <>
                <Check className="h-4 w-4" />
                {dryRun ? 'Validate Changes' : 'Commit & Push'}
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  )
}

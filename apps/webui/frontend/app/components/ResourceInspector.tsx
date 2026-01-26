'use client'

import React, { useState, useEffect, useCallback } from 'react'
import { Editor } from '@monaco-editor/react'
import {
  X,
  Save,
  Loader2,
  AlertTriangle,
  CheckCircle,
  FileCode,
  RefreshCw,
  Copy,
  Download,
} from 'lucide-react'
import { toast } from 'react-hot-toast'
import yaml from 'js-yaml'

interface K8sResource {
  kind: string
  namespace: string
  name: string
  yaml: string
  data: unknown
}

interface ResourceInspectorProps {
  kind: string
  namespace: string
  name: string
  onClose: () => void
}

interface K8sApplyResponse {
  detail?: string
  message?: string
}

export function ResourceInspector({ kind, namespace, name, onClose }: ResourceInspectorProps) {
  const [resource, setResource] = useState<K8sResource | null>(null)
  const [editedYaml, setEditedYaml] = useState('')
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [hasChanges, setHasChanges] = useState(false)
  const [parseError, setParseError] = useState<string | null>(null)

  // ✅ FIX: Wrap fetchResource in useCallback and add to deps
  const fetchResource = useCallback(async () => {
    setLoading(true)
    try {
      const res = await fetch(
        `http://localhost:8000/api/k8s/resources/${kind}/${namespace}/${name}`
      )

      if (!res.ok) {
        throw new Error('Failed to fetch resource')
      }

      const data = (await res.json()) as K8sResource
      setResource(data)
      setEditedYaml(data.yaml)
      setHasChanges(false)
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to load resource'
      console.error('Resource fetch error:', err)
      toast.error(message)
    } finally {
      setLoading(false)
    }
  }, [kind, namespace, name])

  // ✅ FIX: Include fetchResource in deps
  useEffect(() => {
    void fetchResource()
  }, [fetchResource])

  const handleYamlChange = (value: string | undefined) => {
    if (!value) return

    setEditedYaml(value)
    setHasChanges(value !== resource?.yaml)

    // Validate YAML
    try {
      yaml.load(value)
      setParseError(null)
    } catch (err) {
      const message = err instanceof Error ? err.message : 'YAML parse error'
      setParseError(message)
    }
  }

  const handleSave = async () => {
    if (parseError) {
      toast.error('Fix YAML syntax errors before saving')
      return
    }

    setSaving(true)
    try {
      const res = await fetch('http://localhost:8000/api/k8s/apply', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ yaml: editedYaml, namespace }),
      })

      if (!res.ok) {
        const error = (await res.json()) as K8sApplyResponse
        throw new Error(error.detail || 'Failed to apply changes')
      }

      toast.success(`${kind}/${name} updated successfully!`)

      // Refresh resource
      await fetchResource()
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to apply changes'
      console.error('Apply error:', err)
      toast.error(message)
    } finally {
      setSaving(false)
    }
  }

  const handleCopy = () => {
    navigator.clipboard.writeText(editedYaml)
    toast.success('Copied to clipboard')
  }

  const handleDownload = () => {
    const blob = new Blob([editedYaml], { type: 'text/yaml' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `${kind}-${name}.yaml`
    a.click()
    URL.revokeObjectURL(url)
    toast.success('Downloaded')
  }

  return (
    <div className="fixed inset-y-0 right-0 z-50 flex w-[600px] flex-col border-l border-white/10 bg-slate-900 shadow-2xl">
      {/* Header */}
      <div className="flex items-center justify-between border-b border-white/10 bg-black/40 px-6 py-4 backdrop-blur-md">
        <div className="flex items-center gap-3">
          <FileCode className="h-6 w-6 text-indigo-400" />
          <div>
            <h3 className="text-lg font-semibold text-white">Property Inspector</h3>
            <p className="font-mono text-xs text-slate-400">
              {kind}/{name}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={() => void fetchResource()}
            disabled={loading}
            className="rounded-lg p-2 transition-colors hover:bg-white/10"
            title="Refresh"
          >
            <RefreshCw className={`h-4 w-4 text-white ${loading ? 'animate-spin' : ''}`} />
          </button>
          <button
            onClick={handleCopy}
            className="rounded-lg p-2 transition-colors hover:bg-white/10"
            title="Copy YAML"
          >
            <Copy className="h-4 w-4 text-white" />
          </button>
          <button
            onClick={handleDownload}
            className="rounded-lg p-2 transition-colors hover:bg-white/10"
            title="Download YAML"
          >
            <Download className="h-4 w-4 text-white" />
          </button>
          <button
            onClick={onClose}
            className="rounded-lg p-2 transition-colors hover:bg-white/10"
            title="Close"
          >
            <X className="h-5 w-5 text-white" />
          </button>
        </div>
      </div>

      {/* Content */}
      <div className="flex flex-1 flex-col overflow-hidden">
        {loading ? (
          <div className="flex flex-1 items-center justify-center">
            <Loader2 className="h-8 w-8 animate-spin text-indigo-400" />
          </div>
        ) : (
          <>
            {/* Status Bar */}
            <div className="flex items-center justify-between border-b border-white/5 bg-black/20 px-6 py-3">
              <div className="flex items-center gap-4">
                <span className="text-xs text-slate-400">Namespace:</span>
                <span className="font-mono text-xs text-white">{namespace}</span>
              </div>
              {hasChanges && (
                <div className="flex items-center gap-2 text-yellow-400">
                  <AlertTriangle className="h-4 w-4" />
                  <span className="text-xs font-medium">Unsaved changes</span>
                </div>
              )}
              {parseError && (
                <div className="flex items-center gap-2 text-red-400">
                  <AlertTriangle className="h-4 w-4" />
                  <span className="text-xs font-medium">Syntax error</span>
                </div>
              )}
              {!hasChanges && !parseError && resource && (
                <div className="flex items-center gap-2 text-emerald-400">
                  <CheckCircle className="h-4 w-4" />
                  <span className="text-xs font-medium">Valid YAML</span>
                </div>
              )}
            </div>

            {/* Monaco Editor */}
            <div className="flex-1 overflow-hidden">
              <Editor
                height="100%"
                language="yaml"
                theme="vs-dark"
                value={editedYaml}
                onChange={handleYamlChange}
                options={{
                  minimap: { enabled: false },
                  fontSize: 13,
                  lineNumbers: 'on',
                  scrollBeyondLastLine: false,
                  wordWrap: 'on',
                  automaticLayout: true,
                  tabSize: 2,
                  insertSpaces: true,
                  folding: true,
                  renderWhitespace: 'boundary',
                }}
              />
            </div>

            {/* Error Message */}
            {parseError && (
              <div className="border-t border-red-500/20 bg-red-500/10 px-6 py-3">
                <p className="font-mono text-xs text-red-400">{parseError}</p>
              </div>
            )}
          </>
        )}
      </div>

      {/* Footer Actions */}
      <div className="flex items-center justify-between border-t border-white/10 bg-black/40 px-6 py-4 backdrop-blur-md">
        <div className="text-xs text-slate-400">
          Press <kbd className="rounded bg-white/10 px-1.5 py-0.5">Ctrl+S</kbd> to save
        </div>
        <div className="flex gap-3">
          <button
            onClick={() => {
              setEditedYaml(resource?.yaml || '')
              setHasChanges(false)
              setParseError(null)
            }}
            disabled={!hasChanges}
            className="rounded-lg px-4 py-2 text-sm text-white transition-colors hover:bg-white/10 disabled:cursor-not-allowed disabled:opacity-50"
          >
            Discard
          </button>
          <button
            onClick={() => void handleSave()}
            disabled={!hasChanges || !!parseError || saving}
            className="flex items-center gap-2 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-indigo-700 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {saving ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                Applying...
              </>
            ) : (
              <>
                <Save className="h-4 w-4" />
                Apply Changes
              </>
            )}
          </button>
        </div>
      </div>

      {/* Keyboard shortcut handler */}
      <div
        onKeyDown={e => {
          if ((e.ctrlKey || e.metaKey) && e.key === 's') {
            e.preventDefault()
            if (hasChanges && !parseError && !saving) {
              void handleSave()
            }
          }
        }}
        tabIndex={-1}
        className="sr-only"
      />
    </div>
  )
}

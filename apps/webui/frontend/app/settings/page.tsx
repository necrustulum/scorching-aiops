'use client'

import React, { useEffect, useState } from 'react'
import Link from 'next/link'
import { Toaster, toast } from 'react-hot-toast'
import { ArrowLeft, Settings, Save, Loader2 } from 'lucide-react'

interface SettingsData {
  neo4j_uri: string
  neo4j_database: string
  git_repo_url: string
  git_branch: string
  ollama_base_url: string
  vllm_base_url: string
  autonomous_enabled: boolean
}

interface ApiErrorResponse {
  detail?: string
}

export default function SettingsPage() {
  const [settings, setSettings] = useState<SettingsData | null>(null)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    const load = async () => {
      try {
        const res = await fetch('/api/settings', { cache: 'no-store' })
        const data = (await res.json()) as SettingsData | ApiErrorResponse

        if (!res.ok) {
          throw new Error((data as ApiErrorResponse).detail || 'Failed to load')
        }

        setSettings(data as SettingsData)
      } catch (e) {
        const message = e instanceof Error ? e.message : 'Failed to load settings'
        console.error(e)
        toast.error(message)
      } finally {
        setLoading(false)
      }
    }

    load().catch(console.error)
  }, [])

  const handleSave = async () => {
    if (!settings) return

    setSaving(true)
    const toastId = toast.loading('Saving settings...')

    try {
      const res = await fetch('/api/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(settings),
      })

      const data = (await res.json()) as SettingsData | ApiErrorResponse

      if (!res.ok) {
        throw new Error((data as ApiErrorResponse).detail || 'Failed to save')
      }

      toast.success('Settings saved successfully', { id: toastId })
    } catch (e) {
      const message = e instanceof Error ? e.message : 'Failed to save settings'
      console.error(e)
      toast.error(message, { id: toastId })
    } finally {
      setSaving(false)
    }
  }

  // ✅ Type-safe input handler
  const handleInputChange =
    (field: keyof SettingsData) => (e: React.ChangeEvent<HTMLInputElement>) => {
      if (!settings) return

      const value = e.target.type === 'checkbox' ? e.target.checked : e.target.value

      setSettings({
        ...settings,
        [field]: value,
      })
    }

  return (
    <>
      <Toaster position="top-right" />

      {/* Header */}
      <section
        className="glass-card rounded-28px"
        style={{ padding: '2rem 2.5rem', marginBottom: '3rem' }}
      >
        <Link
          href="/aiops/incidents"
          className="glass-interactive inline-flex items-center rounded-2xl font-medium text-white transition-transform hover:scale-105"
          style={{ padding: '0.625rem 1.25rem', marginBottom: '1.5rem' }}
        >
          <ArrowLeft size={20} style={{ marginRight: '0.5rem' }} />
          <span>Back to AIOps</span>
        </Link>

        <div className="flex items-center" style={{ gap: '1rem' }}>
          <div
            className="flex items-center justify-center rounded-28px bg-gradient-to-br from-slate-400 via-gray-500 to-slate-600 shadow-xl shadow-slate-500/40"
            style={{ height: '56px', width: '56px' }}
          >
            <Settings className="text-white" size={28} strokeWidth={1.5} />
          </div>
          <div>
            <h1
              className="text-4xl font-bold tracking-tight text-white"
              style={{ marginBottom: '0.5rem' }}
            >
              System Settings
            </h1>
            <p className="text-base text-white/60">
              Configure AIOps platform integrations and parameters.
            </p>
          </div>
        </div>
      </section>

      {loading ? (
        <div className="glass-card rounded-28px text-center" style={{ padding: '4rem 2.5rem' }}>
          <div
            className="mx-auto h-14 w-14 animate-spin rounded-full border-4 border-white/20 border-t-indigo-400"
            style={{ marginBottom: '1.5rem' }}
          />
          <p className="text-lg text-white">Loading settings...</p>
        </div>
      ) : settings ? (
        <div className="glass-card rounded-28px" style={{ padding: '2.5rem' }}>
          <div className="space-y-6">
            {/* Neo4j Settings */}
            <div>
              <h2 className="mb-4 text-xl font-bold text-white">Neo4j Configuration</h2>
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                <div>
                  <label className="mb-2 block text-sm font-medium text-white/70">Neo4j URI</label>
                  <input
                    type="text"
                    value={settings.neo4j_uri}
                    onChange={handleInputChange('neo4j_uri')}
                    className="w-full rounded-lg border border-white/20 bg-white/10 px-4 py-2 text-white placeholder-white/40 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    placeholder="bolt://localhost:7687"
                  />
                </div>
                <div>
                  <label className="mb-2 block text-sm font-medium text-white/70">
                    Database Name
                  </label>
                  <input
                    type="text"
                    value={settings.neo4j_database}
                    onChange={handleInputChange('neo4j_database')}
                    className="w-full rounded-lg border border-white/20 bg-white/10 px-4 py-2 text-white placeholder-white/40 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    placeholder="neo4j"
                  />
                </div>
              </div>
            </div>

            {/* Git Settings */}
            <div>
              <h2 className="mb-4 text-xl font-bold text-white">Git Repository</h2>
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                <div>
                  <label className="mb-2 block text-sm font-medium text-white/70">
                    Repository URL
                  </label>
                  <input
                    type="text"
                    value={settings.git_repo_url}
                    onChange={handleInputChange('git_repo_url')}
                    className="w-full rounded-lg border border-white/20 bg-white/10 px-4 py-2 text-white placeholder-white/40 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    placeholder="https://github.com/org/repo.git"
                  />
                </div>
                <div>
                  <label className="mb-2 block text-sm font-medium text-white/70">
                    Default Branch
                  </label>
                  <input
                    type="text"
                    value={settings.git_branch}
                    onChange={handleInputChange('git_branch')}
                    className="w-full rounded-lg border border-white/20 bg-white/10 px-4 py-2 text-white placeholder-white/40 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    placeholder="main"
                  />
                </div>
              </div>
            </div>

            {/* LLM Providers */}
            <div>
              <h2 className="mb-4 text-xl font-bold text-white">LLM Providers</h2>
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                <div>
                  <label className="mb-2 block text-sm font-medium text-white/70">
                    Ollama Base URL
                  </label>
                  <input
                    type="text"
                    value={settings.ollama_base_url}
                    onChange={handleInputChange('ollama_base_url')}
                    className="w-full rounded-lg border border-white/20 bg-white/10 px-4 py-2 text-white placeholder-white/40 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    placeholder="http://localhost:11434"
                  />
                </div>
                <div>
                  <label className="mb-2 block text-sm font-medium text-white/70">
                    vLLM Base URL
                  </label>
                  <input
                    type="text"
                    value={settings.vllm_base_url}
                    onChange={handleInputChange('vllm_base_url')}
                    className="w-full rounded-lg border border-white/20 bg-white/10 px-4 py-2 text-white placeholder-white/40 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    placeholder="http://localhost:8000"
                  />
                </div>
              </div>
            </div>

            {/* Autonomous Mode */}
            <div>
              <h2 className="mb-4 text-xl font-bold text-white">Autonomous Mode</h2>
              <label className="flex items-center gap-3">
                <input
                  type="checkbox"
                  checked={settings.autonomous_enabled}
                  onChange={handleInputChange('autonomous_enabled')}
                  className="h-5 w-5 rounded border border-white/20 bg-white/10 focus:ring-2 focus:ring-indigo-500"
                />
                <span className="text-white/80">
                  Enable autonomous incident detection and remediation
                </span>
              </label>
            </div>

            {/* Save Button */}
            <div className="border-t border-white/10 pt-4">
              <button
                onClick={() => void handleSave()}
                disabled={saving}
                className="flex items-center gap-2 rounded-lg bg-indigo-600 px-6 py-3 font-medium text-white transition hover:bg-indigo-700 disabled:opacity-50"
              >
                {saving ? (
                  <>
                    <Loader2 size={20} className="animate-spin" />
                    Saving...
                  </>
                ) : (
                  <>
                    <Save size={20} />
                    Save Settings
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      ) : (
        <div className="glass-card rounded-28px text-center" style={{ padding: '5rem 2.5rem' }}>
          <Settings
            className="mx-auto h-24 w-24 text-amber-400"
            strokeWidth={1.5}
            style={{ marginBottom: '2rem' }}
          />
          <p className="text-3xl font-semibold text-white" style={{ marginBottom: '1rem' }}>
            Settings unavailable
          </p>
          <p className="text-lg text-white/50">Could not load system settings.</p>
        </div>
      )}
    </>
  )
}

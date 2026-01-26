'use client'

import React, { useEffect, useState } from 'react'
import Link from 'next/link'
import { Toaster, toast } from 'react-hot-toast'
import { ArrowLeft, Bot, Play, Square, RefreshCw, Clock } from 'lucide-react'

interface AutonomousStatus {
  enabled: boolean
  last_run?: string | null
  total_runs: number
  success_rate: number
}

interface ApiErrorResponse {
  detail?: string
}

export default function AutonomousPage() {
  const [status, setStatus] = useState<AutonomousStatus | null>(null)
  const [loading, setLoading] = useState(true)
  const [toggling, setToggling] = useState(false)

  const fetchStatus = async () => {
    setLoading(true)
    try {
      const res = await fetch('/api/autonomous/status', { cache: 'no-store' })
      const data = (await res.json()) as AutonomousStatus | ApiErrorResponse

      if (!res.ok) {
        throw new Error((data as ApiErrorResponse).detail || 'Failed to load')
      }

      setStatus(data as AutonomousStatus)
    } catch (e) {
      const message = e instanceof Error ? e.message : 'Failed to load autonomous status'
      console.error(e)
      toast.error(message)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    fetchStatus().catch(console.error)
  }, [])

  const handleToggle = async () => {
    if (!status) return

    setToggling(true)
    const toastId = toast.loading(
      status.enabled ? 'Disabling autonomous mode...' : 'Enabling autonomous mode...'
    )

    try {
      const res = await fetch('/api/autonomous/toggle', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled: !status.enabled }),
      })

      const data = (await res.json()) as AutonomousStatus | ApiErrorResponse

      if (!res.ok) {
        throw new Error((data as ApiErrorResponse).detail || 'Failed to toggle')
      }

      toast.success(status.enabled ? 'Autonomous mode disabled' : 'Autonomous mode enabled', {
        id: toastId,
      })
      await fetchStatus()
    } catch (e) {
      const message = e instanceof Error ? e.message : 'Failed to toggle autonomous mode'
      console.error(e)
      toast.error(message, { id: toastId })
    } finally {
      setToggling(false)
    }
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
            className="flex items-center justify-center rounded-28px bg-gradient-to-br from-purple-400 via-indigo-500 to-purple-600 shadow-xl shadow-purple-500/40"
            style={{ height: '56px', width: '56px' }}
          >
            <Bot className="text-white" size={28} strokeWidth={1.5} />
          </div>
          <div>
            <h1
              className="text-4xl font-bold tracking-tight text-white"
              style={{ marginBottom: '0.5rem' }}
            >
              Autonomous Remediation
            </h1>
            <p className="text-base text-white/60">
              AI-driven automatic incident detection and remediation with GitOps integration.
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
          <p className="text-lg text-white">Loading autonomous status...</p>
        </div>
      ) : status ? (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
          {/* Status Card */}
          <div className="glass-card rounded-28px" style={{ padding: '2rem' }}>
            <div className="flex items-center justify-between" style={{ marginBottom: '1.5rem' }}>
              <h2 className="text-lg font-semibold text-white">Current Status</h2>
              <div
                className={`rounded-full border px-3 py-1 text-xs font-bold ${
                  status.enabled
                    ? 'border-emerald-500/50 bg-emerald-500/20 text-emerald-400'
                    : 'border-slate-500/50 bg-slate-500/20 text-slate-400'
                }`}
              >
                {status.enabled ? 'ACTIVE' : 'INACTIVE'}
              </div>
            </div>

            <button
              onClick={() => void handleToggle()}
              disabled={toggling}
              className={`flex w-full items-center justify-center gap-2 rounded-lg px-4 py-3 font-medium transition ${
                status.enabled
                  ? 'bg-red-600 text-white hover:bg-red-700'
                  : 'bg-emerald-600 text-white hover:bg-emerald-700'
              } disabled:opacity-50`}
            >
              {status.enabled ? (
                <>
                  <Square size={16} />
                  {toggling ? 'Disabling...' : 'Disable Autonomous Mode'}
                </>
              ) : (
                <>
                  <Play size={16} />
                  {toggling ? 'Enabling...' : 'Enable Autonomous Mode'}
                </>
              )}
            </button>

            <button
              onClick={() => void fetchStatus()}
              disabled={loading}
              className="mt-3 flex w-full items-center justify-center gap-2 rounded-lg bg-white/10 px-4 py-2 font-medium text-white transition hover:bg-white/20 disabled:opacity-50"
            >
              <RefreshCw size={16} className={loading ? 'animate-spin' : ''} />
              Refresh Status
            </button>
          </div>

          {/* Statistics */}
          <div className="glass-card rounded-28px lg:col-span-2" style={{ padding: '2rem' }}>
            <h2 className="text-lg font-semibold text-white" style={{ marginBottom: '1.5rem' }}>
              Statistics
            </h2>

            <div className="grid grid-cols-3 gap-4">
              <div className="rounded-lg bg-white/5 p-4">
                <p className="mb-1 text-sm text-white/60">Total Runs</p>
                <p className="text-3xl font-bold text-white">{status.total_runs}</p>
              </div>

              <div className="rounded-lg bg-white/5 p-4">
                <p className="mb-1 text-sm text-white/60">Success Rate</p>
                <p className="text-3xl font-bold text-white">
                  {(status.success_rate * 100).toFixed(0)}%
                </p>
              </div>

              <div className="rounded-lg bg-white/5 p-4">
                <p className="mb-1 text-sm text-white/60">Last Run</p>
                <div className="flex items-center gap-2">
                  <Clock size={20} className="text-white/60" />
                  <p className="font-mono text-sm text-white">
                    {status.last_run ? new Date(status.last_run).toLocaleString() : 'Never'}
                  </p>
                </div>
              </div>
            </div>

            <div className="mt-6 rounded-lg border border-indigo-500/20 bg-indigo-500/10 p-4">
              <h3 className="mb-2 text-sm font-semibold text-indigo-300">How it works</h3>
              <ul className="space-y-1 text-sm text-white/70">
                <li>• Continuously monitors system health and performance metrics</li>
                <li>• Detects anomalies and incidents using ML models</li>
                <li>• Automatically generates remediation plans via DevInfra</li>
                <li>• Applies changes through GitOps workflow with validation</li>
                <li>• Tracks results and learns from feedback</li>
              </ul>
            </div>
          </div>
        </div>
      ) : (
        <div className="glass-card rounded-28px text-center" style={{ padding: '5rem 2.5rem' }}>
          <Bot
            className="mx-auto h-24 w-24 text-amber-400"
            strokeWidth={1.5}
            style={{ marginBottom: '2rem' }}
          />
          <p className="text-3xl font-semibold text-white" style={{ marginBottom: '1rem' }}>
            Status unavailable
          </p>
          <p className="text-lg text-white/50">Could not load autonomous mode status.</p>
        </div>
      )}
    </>
  )
}

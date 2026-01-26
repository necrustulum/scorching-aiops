'use client'

import React, { useEffect, useState } from 'react'
import Link from 'next/link'
import { Toaster, toast } from 'react-hot-toast'
import { ArrowLeft, Activity, TrendingUp } from 'lucide-react'

interface MetricsSummary {
  total_incidents: number
  avg_mttr_minutes: number
  success_rate: number
  active_alerts: number
}

interface ApiErrorResponse {
  detail?: string
}

export default function MetricsPage() {
  const [metrics, setMetrics] = useState<MetricsSummary | null>(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    const load = async () => {
      try {
        const res = await fetch('/api/metrics/summary', { cache: 'no-store' })
        const data = (await res.json()) as MetricsSummary | ApiErrorResponse

        if (!res.ok) {
          throw new Error((data as ApiErrorResponse).detail || 'Failed to load')
        }

        setMetrics(data as MetricsSummary)
      } catch (e) {
        const message = e instanceof Error ? e.message : 'Failed to load metrics'
        console.error(e)
        toast.error(message)
      } finally {
        setLoading(false)
      }
    }

    load().catch(console.error)
  }, [])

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
            className="flex items-center justify-center rounded-28px bg-gradient-to-br from-blue-400 via-cyan-500 to-teal-500 shadow-xl shadow-blue-500/40"
            style={{ height: '56px', width: '56px' }}
          >
            <Activity className="text-white" size={28} strokeWidth={1.5} />
          </div>
          <div>
            <h1
              className="text-4xl font-bold tracking-tight text-white"
              style={{ marginBottom: '0.5rem' }}
            >
              Metrics & Analytics
            </h1>
            <p className="text-base text-white/60">
              System performance and incident response metrics.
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
          <p className="text-lg text-white">Loading metrics...</p>
        </div>
      ) : metrics ? (
        <div className="grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-4">
          {/* Total Incidents */}
          <div className="glass-card rounded-28px" style={{ padding: '2rem' }}>
            <div className="flex items-center justify-between" style={{ marginBottom: '1rem' }}>
              <h3 className="text-sm font-semibold text-white/60">Total Incidents</h3>
              <Activity className="h-5 w-5 text-blue-400" />
            </div>
            <p className="text-4xl font-bold text-white">{metrics.total_incidents}</p>
            <p className="mt-2 text-xs text-white/50">All time</p>
          </div>

          {/* MTTR */}
          <div className="glass-card rounded-28px" style={{ padding: '2rem' }}>
            <div className="flex items-center justify-between" style={{ marginBottom: '1rem' }}>
              <h3 className="text-sm font-semibold text-white/60">Avg MTTR</h3>
              <TrendingUp className="h-5 w-5 text-emerald-400" />
            </div>
            <p className="text-4xl font-bold text-white">{metrics.avg_mttr_minutes.toFixed(1)}</p>
            <p className="mt-2 text-xs text-white/50">minutes</p>
          </div>

          {/* Success Rate */}
          <div className="glass-card rounded-28px" style={{ padding: '2rem' }}>
            <div className="flex items-center justify-between" style={{ marginBottom: '1rem' }}>
              <h3 className="text-sm font-semibold text-white/60">Success Rate</h3>
              <TrendingUp className="h-5 w-5 text-purple-400" />
            </div>
            <p className="text-4xl font-bold text-white">
              {(metrics.success_rate * 100).toFixed(0)}%
            </p>
            <p className="mt-2 text-xs text-white/50">remediation success</p>
          </div>

          {/* Active Alerts */}
          <div className="glass-card rounded-28px" style={{ padding: '2rem' }}>
            <div className="flex items-center justify-between" style={{ marginBottom: '1rem' }}>
              <h3 className="text-sm font-semibold text-white/60">Active Alerts</h3>
              <Activity className="h-5 w-5 text-amber-400" />
            </div>
            <p className="text-4xl font-bold text-white">{metrics.active_alerts}</p>
            <p className="mt-2 text-xs text-white/50">currently active</p>
          </div>
        </div>
      ) : (
        <div className="glass-card rounded-28px text-center" style={{ padding: '5rem 2.5rem' }}>
          <Activity
            className="mx-auto h-24 w-24 text-amber-400"
            strokeWidth={1.5}
            style={{ marginBottom: '2rem' }}
          />
          <p className="text-3xl font-semibold text-white" style={{ marginBottom: '1rem' }}>
            No metrics available
          </p>
          <p className="text-lg text-white/50">Start using the system to see metrics.</p>
        </div>
      )}
    </>
  )
}

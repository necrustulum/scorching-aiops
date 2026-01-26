'use client'

import React, { useEffect, useRef, useCallback } from 'react'
import { toast } from 'react-hot-toast'
import { AlertTriangle, Zap, TrendingUp, Clock, X, ExternalLink, Shield, Gauge } from 'lucide-react'

interface PredictiveAlert {
  id: string
  type: 'cpu' | 'memory' | 'disk' | 'latency' | 'error_rate' | 'custom'
  confidence: number
  predicted_time: string
  affected_service: string
  suggested_action: string
  metrics: Record<string, unknown>
  severity: 'low' | 'medium' | 'high' | 'critical'
}

const MAX_CONCURRENT_TOASTS = 3

export function PredictiveAlertMonitor() {
  const fetchIntervalRef = useRef<NodeJS.Timeout | null>(null)
  const lastFetchRef = useRef<number>(0)
  const isMountedRef = useRef(true)
  const displayedAlertsRef = useRef<Set<string>>(new Set())
  const activeToastCountRef = useRef(0)
  const alertsRef = useRef<PredictiveAlert[]>([])

  const showPredictiveToast = useCallback((alert: PredictiveAlert) => {
    const minutesUntil = Math.floor(
      (new Date(alert.predicted_time).getTime() - Date.now()) / 1000 / 60
    )

    const severityColors: Record<string, string> = {
      low: 'bg-blue-500/20 border-blue-500/50',
      medium: 'bg-yellow-500/20 border-yellow-500/50',
      high: 'bg-orange-500/20 border-orange-500/50',
      critical: 'bg-red-500/20 border-red-500/50',
    }

    const severityIcons: Record<string, React.ReactNode> = {
      low: <Shield className="h-5 w-5 text-blue-400" />,
      medium: <Gauge className="h-5 w-5 text-yellow-400" />,
      high: <TrendingUp className="h-5 w-5 text-orange-400" />,
      critical: <AlertTriangle className="h-5 w-5 text-red-400" />,
    }

    activeToastCountRef.current += 1

    toast.custom(
      t => (
        <div
          className={`${severityColors[alert.severity]} max-w-md space-y-3 rounded-lg border p-4 shadow-xl`}
        >
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-start gap-2">
              {severityIcons[alert.severity]}
              <div className="space-y-1">
                <div className="font-bold text-white">Predictive Alert</div>
                <div className="text-xs text-slate-300">
                  {(alert.confidence * 100).toFixed(0)}% confidence
                </div>
              </div>
            </div>
            <button
              onClick={() => {
                toast.dismiss(t.id)
                activeToastCountRef.current = Math.max(0, activeToastCountRef.current - 1)
              }}
              className="rounded p-1 transition hover:bg-white/20"
            >
              <X className="h-4 w-4 text-slate-300" />
            </button>
          </div>

          <div className="space-y-2 text-sm">
            <div className="flex items-center justify-between">
              <span className="text-slate-300">Type:</span>
              <span className="font-bold uppercase text-white">{alert.type}</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-slate-300">Service:</span>
              <span className="font-mono text-xs text-white">{alert.affected_service}</span>
            </div>
            <div className="flex items-center gap-2 text-slate-300">
              <Clock className="h-4 w-4" />
              <span>
                Predicted in {minutesUntil} minute{minutesUntil !== 1 ? 's' : ''}
              </span>
            </div>
          </div>

          <div className="rounded bg-black/30 p-2">
            <div className="mb-1 text-xs font-bold text-slate-300">Suggested Action:</div>
            <div className="text-sm text-slate-200">{alert.suggested_action}</div>
          </div>

          <div className="flex gap-2 border-t border-white/10 pt-2">
            <button
              onClick={async () => {
                try {
                  const res = await fetch('http://localhost:8000/api/predictive/auto-scale', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                      service_name: alert.affected_service,
                      target_replicas: 4,
                    }),
                  })

                  if (res.ok) {
                    toast.success('✅ Auto-scaling triggered!', { id: t.id })
                    setTimeout(() => {
                      toast.dismiss(t.id)
                      activeToastCountRef.current = Math.max(0, activeToastCountRef.current - 1)
                    }, 2000)
                  } else {
                    toast.error('Failed to trigger auto-scale', { id: t.id })
                  }
                } catch (err) {
                  console.error('Auto-scale error:', err)
                  toast.error('Failed to trigger auto-scale', { id: t.id })
                }
              }}
              className="flex flex-1 items-center justify-center gap-2 rounded-lg bg-white px-3 py-2 text-sm font-bold text-orange-600 transition hover:bg-white/90"
            >
              <Zap className="h-4 w-4" />
              Auto-Fix Now
            </button>

            <button
              onClick={() => {
                window.location.href = '/aiops/incidents'
              }}
              className="flex flex-1 items-center justify-center gap-2 rounded-lg bg-white/20 px-3 py-2 text-sm text-white transition hover:bg-white/30"
            >
              <ExternalLink className="h-4 w-4" />
              Details
            </button>
          </div>
        </div>
      ),
      {
        duration: 30000,
        position: 'top-right',
      }
    )

    setTimeout(() => {
      activeToastCountRef.current = Math.max(0, activeToastCountRef.current - 1)
    }, 30000)
  }, [])

  const fetchAlerts = useCallback(async () => {
    if (!isMountedRef.current) return

    const now = Date.now()
    if (now - lastFetchRef.current < 10000) return

    lastFetchRef.current = now

    try {
      const res = await fetch('http://localhost:8000/api/predictive/alerts', {
        method: 'GET',
        cache: 'no-store',
      })

      if (!res.ok) {
        if (res.status === 429) {
          console.warn('[Alerts] Rate limited')
        } else if (res.status >= 500) {
          console.error('[Alerts] Server error:', res.status)
        }
        return
      }

      const data = (await res.json()) as PredictiveAlert[]

      if (!isMountedRef.current) return

      const newAlerts = data.filter(alert => {
        const isNew = !alertsRef.current.find(a => a.id === alert.id)
        const notDisplayed = !displayedAlertsRef.current.has(alert.id)
        return isNew && notDisplayed
      })

      newAlerts.forEach(alert => {
        if (activeToastCountRef.current < MAX_CONCURRENT_TOASTS) {
          showPredictiveToast(alert)
          displayedAlertsRef.current.add(alert.id)
        }
      })

      alertsRef.current = data
    } catch (err) {
      console.error('[Alerts] Fetch error:', err)
    }
  }, [showPredictiveToast])

  // ✅ FIX: Async IIFE pattern instead of direct call
  useEffect(() => {
    isMountedRef.current = true

    void (async () => {
      await fetchAlerts()
    })()

    fetchIntervalRef.current = setInterval(() => {
      void fetchAlerts()
    }, 30000)

    return () => {
      isMountedRef.current = false
      if (fetchIntervalRef.current) {
        clearInterval(fetchIntervalRef.current)
      }
    }
  }, [fetchAlerts])

  return null
}

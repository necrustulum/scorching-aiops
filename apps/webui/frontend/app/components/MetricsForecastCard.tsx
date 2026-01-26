'use client'

import React, { useEffect, useState } from 'react'
import { TrendingUp, Activity } from 'lucide-react'
import { fetchAPI, isApiError } from '@/lib/api'

interface ForecastDataPoint {
  timestamp: string
  incidents: number
  mttr: number
}

interface ForecastResponse {
  forecast: ForecastDataPoint[]
  model: string
  accuracy: number
}

export default function MetricsForecastCard() {
  const [forecastIncidents, setForecastIncidents] = useState<number | null>(null)
  const [forecastMttr, setForecastMttr] = useState<number | null>(null)
  const [latest, setLatest] = useState<ForecastDataPoint | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    void loadForecast()
  }, [])

  const loadForecast = async () => {
    setLoading(true)
    setError(null)

    try {
      const data = await fetchAPI<ForecastResponse>('/api/metrics/forecast', {
        timeout: 10000,
      })

      if (data.forecast && data.forecast.length > 0) {
        const nextHour = data.forecast[0]
        setForecastIncidents(nextHour.incidents)
        setForecastMttr(nextHour.mttr)
        setLatest(data.forecast[data.forecast.length - 1])
      }
    } catch (e) {
      console.error('[MetricsForecastCard] Error:', e)

      // ✅ Type-safe error handling
      if (isApiError(e)) {
        const message =
          e.status === 0 ? 'Backend offline' : e.status === 408 ? 'Request timeout' : e.message
        setError(message)
      } else if (e instanceof Error) {
        setError(e.message)
      } else {
        setError('Failed to load forecast')
      }
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="glass-card rounded-28 p-6">
      <div className="mb-4 flex items-center gap-3">
        <TrendingUp className="h-6 w-6 text-purple-400" />
        <h3 className="text-xl font-bold text-white">
          Forecast for the next hour (incidents & MTTR)
        </h3>
      </div>

      {loading ? (
        <div className="flex items-center justify-center py-8">
          <div className="h-8 w-8 animate-spin rounded-full border-b-2 border-purple-500" />
        </div>
      ) : error ? (
        <div className="rounded-lg border border-red-500/20 bg-red-500/10 p-3 text-sm text-red-400">
          {error}
        </div>
      ) : !forecastIncidents && !forecastMttr ? (
        <div className="py-4 text-center text-slate-400">No data available.</div>
      ) : (
        <div className="grid grid-cols-2 gap-4">
          <div className="rounded-lg border border-purple-500/20 bg-purple-500/10 p-4">
            <div className="mb-2 flex items-center gap-2">
              <Activity className="h-4 w-4 text-purple-400" />
              <span className="text-sm text-slate-300">Predicted Incidents</span>
            </div>
            <div className="text-2xl font-bold text-white">
              {forecastIncidents !== null ? forecastIncidents.toFixed(1) : '—'}
            </div>
            <div className="mt-1 text-xs text-slate-400">
              Last window: {latest ? latest.incidents : '—'}
            </div>
          </div>

          <div className="rounded-lg border border-purple-500/20 bg-purple-500/10 p-4">
            <div className="mb-2 flex items-center gap-2">
              <Activity className="h-4 w-4 text-purple-400" />
              <span className="text-sm text-slate-300">Predicted MTTR (sec)</span>
            </div>
            <div className="text-2xl font-bold text-white">
              {forecastMttr !== null ? forecastMttr.toFixed(1) : '—'}
            </div>
            <div className="mt-1 text-xs text-slate-400">
              Last window: {latest?.mttr != null ? latest.mttr.toFixed(1) : '—'}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

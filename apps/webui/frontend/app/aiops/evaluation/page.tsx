'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { Toaster, toast } from 'react-hot-toast';
import { ArrowLeft, Activity, Clock, Check } from 'lucide-react';

interface EvaluationRun {
  scenario_id: string;
  iteration: number;
  started_at: string;
  detected_at?: string | null;
  remediated_at?: string | null;
  success: boolean;
  playbook?: string | null;
  mode?: string | null;
  incident_id?: string | null;
  mttr_minutes?: number | null;
  detection_delay_seconds?: number | null;
}

interface EvaluationSummaryItem {
  scenario_id: string;
  runs: number;
  avg_mttr_minutes: number;
  success_rate: number;
}

export default function EvaluationPage() {
  const [summary, setSummary] = useState<EvaluationSummaryItem[]>([]);
  const [runs, setRuns] = useState<EvaluationRun[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const fetchAll = async () => {
      try {
        const [sRes, rRes] = await Promise.all([
          fetch('/api/evaluation/summary', { cache: 'no-store' }),
          fetch('/api/evaluation/runs?limit=100', { cache: 'no-store' }),
        ]);

        const sData = await sRes.json();
        const rData = await rRes.json();

        if (!sRes.ok) {
          throw new Error(sData?.detail || 'Failed to load summary');
        }
        if (!rRes.ok) {
          throw new Error(rData?.detail || 'Failed to load runs');
        }

        setSummary(Array.isArray(sData) ? sData : []);
        setRuns(Array.isArray(rData) ? rData : []);
      } catch (e: any) {
        console.error('Failed to load evaluation data', e);
        toast.error(e?.message || 'Failed to load evaluation data');
      } finally {
        setLoading(false);
      }
    };

    fetchAll().catch(console.error);
  }, []);

  const formatTime = (iso?: string | null) =>
    iso ? new Date(iso).toLocaleString() : '—';

  const formatPercent = (x: number) => `${(x * 100).toFixed(0)}%`;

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
          className="glass-interactive inline-flex items-center rounded-2xl text-white font-medium hover:scale-105 transition-transform"
          style={{ padding: '0.625rem 1.25rem', marginBottom: '1.5rem' }}
        >
          <ArrowLeft size={20} style={{ marginRight: '0.5rem' }} />
          <span>Back to AIOps</span>
        </Link>

        <div className="flex items-center" style={{ gap: '1rem' }}>
          <div
            className="rounded-28px bg-gradient-to-br from-emerald-400 via-cyan-500 to-indigo-500 flex items-center justify-center shadow-xl shadow-emerald-500/40"
            style={{ height: '56px', width: '56px' }}
          >
            <Activity className="text-white" size={28} strokeWidth={1.5} />
          </div>
          <div>
            <h1
              className="text-4xl font-bold text-white tracking-tight"
              style={{ marginBottom: '0.5rem' }}
            >
              Evaluation & Scenarios Benchmark
            </h1>
            <p className="text-white/60 text-base">
              MTTR и уровень успеха авто‑ремедиаций по сценариям нагрузок.
            </p>
          </div>
        </div>
      </section>

      {loading ? (
        <div
          className="glass-card rounded-28px text-center"
          style={{ padding: '4rem 2.5rem' }}
        >
          <div
            className="w-14 h-14 border-4 border-white/20 border-t-indigo-400 rounded-full animate-spin mx-auto"
            style={{ marginBottom: '1.5rem' }}
          />
          <p className="text-white text-lg">Loading incident analysis...</p>
        </div>
      ) : summary.length === 0 && runs.length === 0 ? (
        <div
          className="glass-card rounded-28px text-center"
          style={{ padding: '5rem 2.5rem' }}
        >
          <Check
            className="w-24 h-24 text-emerald-400 mx-auto"
            strokeWidth={1.5}
            style={{ marginBottom: '2rem' }}
          />
          <p
            className="text-3xl font-semibold text-white"
            style={{ marginBottom: '1rem' }}
          >
            All Clear
          </p>
          <p className="text-white/50 text-lg">
            No evaluation runs yet. System ready for scenarios.
          </p>
        </div>
      ) : (
        <div
          className="grid grid-cols-1 lg:grid-cols-3"
          style={{ gap: '1.5rem', marginBottom: '3rem' }}
        >
          {/* Summary */}
          <div
            className="glass-card rounded-28px lg:col-span-1"
            style={{ padding: '2rem' }}
          >
            <div
              className="flex items-center justify-between"
              style={{ marginBottom: '1.5rem' }}
            >
              <div>
                <h2 className="text-lg font-semibold text-white">
                  Scenario MTTR & Success
                </h2>
                <p className="text-sm text-white/60" style={{ marginTop: '0.25rem' }}>
                  Среднее время восстановления и доля успешных прогонов.
                </p>
              </div>
              <Clock className="text-sky-300" size={22} />
            </div>

            <div className="overflow-x-auto">
              <table className="min-w-full text-sm text-left text-white/80">
                <thead>
                  <tr className="text-xs uppercase tracking-wide text-white/40 border-b border-white/10">
                    <th style={{ padding: '0.75rem 1rem 0.75rem 0' }}>
                      Scenario
                    </th>
                    <th
                      className="text-right"
                      style={{ padding: '0.75rem 1rem 0.75rem 0' }}
                    >
                      Runs
                    </th>
                    <th
                      className="text-right"
                      style={{ padding: '0.75rem 1rem 0.75rem 0' }}
                    >
                      Avg MTTR
                    </th>
                    <th
                      className="text-right"
                      style={{ padding: '0.75rem 0.25rem 0.75rem 0' }}
                    >
                      Success
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {summary.length === 0 ? (
                    <tr>
                      <td
                        colSpan={4}
                        className="text-center text-white/60"
                        style={{ padding: '1.5rem 0' }}
                      >
                        No evaluation runs yet.
                      </td>
                    </tr>
                  ) : (
                    summary.map((item) => (
                      <tr
                        key={item.scenario_id}
                        className="border-b border-white/5 last:border-0 hover:bg-white/5 transition-colors"
                      >
                        <td
                          className="font-mono text-xs text-emerald-300"
                          style={{ padding: '1rem 1rem 1rem 0' }}
                        >
                          {item.scenario_id}
                        </td>
                        <td
                          className="text-right text-white/90"
                          style={{ padding: '1rem 1rem 1rem 0' }}
                        >
                          {item.runs}
                        </td>
                        <td
                          className="text-right text-white/90"
                          style={{ padding: '1rem 1rem 1rem 0' }}
                        >
                          {item.avg_mttr_minutes.toFixed(1)}
                        </td>
                        <td
                          className="text-right"
                          style={{ padding: '1rem 0.25rem 1rem 0' }}
                        >
                          <span
                            className={`rounded-full text-xs font-mono font-medium border ${
                              item.success_rate >= 0.8
                                ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40'
                                : item.success_rate >= 0.5
                                ? 'bg-amber-500/15 text-amber-300 border-amber-500/40'
                                : 'bg-rose-500/15 text-rose-300 border-rose-500/40'
                            }`}
                            style={{ padding: '0.375rem 0.75rem' }}
                          >
                            {formatPercent(item.success_rate)}
                          </span>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Latest runs */}
          <div
            className="glass-card rounded-28px lg:col-span-2"
            style={{ padding: '2rem' }}
          >
            <div style={{ marginBottom: '1.5rem' }}>
              <h2 className="text-lg font-semibold text-white">
                Latest scenario runs
              </h2>
              <p className="text-sm text-white/60" style={{ marginTop: '0.25rem' }}>
                Последние 100 прогонов с выбранными плейбуками.
              </p>
            </div>

            <div className="overflow-x-auto">
              <table className="min-w-full text-sm text-left text-white/80">
                <thead>
                  <tr className="text-xs uppercase tracking-wide text-white/40 border-b border-white/10">
                    <th style={{ padding: '0.75rem 1rem 0.75rem 0' }}>
                      Scenario
                    </th>
                    <th style={{ padding: '0.75rem 1rem 0.75rem 0' }}>Iter</th>
                    <th style={{ padding: '0.75rem 1rem 0.75rem 0' }}>Mode</th>
                    <th style={{ padding: '0.75rem 1rem 0.75rem 0' }}>
                      Playbook
                    </th>
                    <th style={{ padding: '0.75rem 1rem 0.75rem 0' }}>
                      MTTR (min)
                    </th>
                    <th style={{ padding: '0.75rem 1rem 0.75rem 0' }}>
                      Detected
                    </th>
                    <th style={{ padding: '0.75rem 1rem 0.75rem 0' }}>
                      Remediated
                    </th>
                    <th
                      className="text-right"
                      style={{ padding: '0.75rem 0.5rem 0.75rem 0' }}
                    >
                      Status
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {runs.length === 0 ? (
                    <tr>
                      <td
                        colSpan={8}
                        className="text-center text-white/60"
                        style={{ padding: '1.5rem 0' }}
                      >
                        No scenario runs recorded.
                      </td>
                    </tr>
                  ) : (
                    runs.map((run, idx) => (
                      <tr
                        key={`${run.scenario_id}-${run.iteration}-${idx}`}
                        className="border-b border-white/5 last:border-0 hover:bg-white/5 transition-colors"
                      >
                        <td
                          className="font-mono text-xs text-emerald-300"
                          style={{ padding: '1rem 1rem 1rem 0' }}
                        >
                          {run.scenario_id}
                        </td>
                        <td
                          className="text-white/90"
                          style={{ padding: '1rem 1rem 1rem 0' }}
                        >
                          {run.iteration}
                        </td>
                        <td
                          className="text-xs text-white/70"
                          style={{ padding: '1rem 1rem 1rem 0' }}
                        >
                          {run.mode || '—'}
                        </td>
                        <td
                          className="text-xs text-white/70"
                          style={{ padding: '1rem 1rem 1rem 0' }}
                        >
                          {run.playbook || '—'}
                        </td>
                        <td
                          className="text-white/90"
                          style={{ padding: '1rem 1rem 1rem 0' }}
                        >
                          {run.mttr_minutes != null
                            ? run.mttr_minutes.toFixed(1)
                            : '—'}
                        </td>
                        <td
                          className="text-xs text-white/60 whitespace-nowrap"
                          style={{ padding: '1rem 1rem 1rem 0' }}
                        >
                          {formatTime(run.detected_at)}
                        </td>
                        <td
                          className="text-xs text-white/60 whitespace-nowrap"
                          style={{ padding: '1rem 1rem 1rem 0' }}
                        >
                          {formatTime(run.remediated_at)}
                        </td>
                        <td
                          className="text-right"
                          style={{ padding: '1rem 0.5rem 1rem 0' }}
                        >
                          <span
                            className={`rounded-full text-xs font-mono font-medium border ${
                              run.success
                                ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40'
                                : 'bg-rose-500/15 text-rose-300 border-rose-500/40'
                            }`}
                            style={{ padding: '0.375rem 0.75rem' }}
                          >
                            {run.success ? 'SUCCESS' : 'FAILED'}
                          </span>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

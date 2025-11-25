'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { Toaster, toast } from 'react-hot-toast';
import { ArrowLeft, Activity, Clock } from 'lucide-react';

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
  success_rate: number; // 0..1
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
    <div className="min-h-screen gradient-bg-warm p-12">
      <Toaster position="top-right" />

      <div className="max-w-7xl mx-auto space-y-10">
        {/* Back */}
        <div>
          <Link
            href="/aiops/incidents"
            className="glass-interactive inline-flex items-center px-7 py-3.5 rounded-2xl text-white font-medium space-x-3 hover:scale-105 transition-transform"
          >
            <ArrowLeft size={22} />
            <span>Back to AIOps</span>
          </Link>
        </div>

        {/* Header */}
        <section className="glass-card rounded-[32px] px-10 py-9 flex items-center justify-between">
          <div className="flex items-center gap-6">
            <div className="h-14 w-14 rounded-[28px] bg-gradient-to-br from-emerald-400 via-cyan-500 to-indigo-500 flex items-center justify-center shadow-xl shadow-emerald-500/40">
              <Activity className="text-white" size={28} />
            </div>
            <div>
              <h1 className="text-3xl font-bold text-white tracking-tight">
                Evaluation & Scenarios Benchmark
              </h1>
              <p className="text-base text-white/70 mt-1.5">
                MTTR и уровень успеха авто‑ремедиаций по сценариям нагрузок.
              </p>
            </div>
          </div>
        </section>

        {loading ? (
          <div className="glass-card rounded-[32px] px-10 py-12 flex items-center justify-center text-white/70 text-base">
            <div className="animate-spin w-7 h-7 border-2 border-white/30 border-t-white rounded-full mr-4" />
            <span>Loading incident analysis...</span>
          </div>
        ) : (
          <section className="grid grid-cols-1 lg:grid-cols-3 gap-10">
            {/* Summary per scenario */}
            <div className="glass-card rounded-[32px] p-8 lg:col-span-1 overflow-hidden flex flex-col">
              <div className="flex items-center justify-between mb-6">
                <div>
                  <h2 className="text-lg font-semibold text-slate-100">
                    Scenario MTTR &amp; Success
                  </h2>
                  <p className="text-sm text-slate-300/80 mt-1.5 leading-relaxed">
                    Среднее время восстановления и доля успешных прогонов.
                  </p>
                </div>
                <Clock className="text-sky-300 opacity-80" size={22} />
              </div>

              <div className="overflow-x-auto flex-1">
                <table className="min-w-full text-sm text-left text-white/80">
                  <thead>
                    <tr className="text-xs uppercase tracking-wide text-white/40 border-b border-white/10">
                      <th className="py-3 pr-4 font-medium">Scenario</th>
                      <th className="py-3 pr-4 text-right font-medium">Runs</th>
                      <th className="py-3 pr-4 text-right font-medium">
                        Avg MTTR
                      </th>
                      <th className="py-3 pr-1 text-right font-medium">
                        Success
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {summary.length === 0 ? (
                      <tr>
                        <td
                          colSpan={4}
                          className="py-6 text-center text-white/60"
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
                          <td className="py-4 pr-4 font-mono text-xs text-emerald-300 tracking-wide">
                            {item.scenario_id}
                          </td>
                          <td className="py-4 pr-4 text-right text-white/90">
                            {item.runs}
                          </td>
                          <td className="py-4 pr-4 text-right text-white/90">
                            {item.avg_mttr_minutes.toFixed(1)}
                          </td>
                          <td className="py-4 pr-1 text-right">
                            <span
                              className={`px-3 py-1 rounded-full text-[11px] font-mono font-medium border ${
                                item.success_rate >= 0.8
                                  ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40'
                                  : item.success_rate >= 0.5
                                  ? 'bg-amber-500/15 text-amber-300 border-amber-500/40'
                                  : 'bg-rose-500/15 text-rose-300 border-rose-500/40'
                              }`}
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
            <div className="glass-card rounded-[32px] p-8 lg:col-span-2 overflow-hidden flex flex-col">
              <div className="flex items-center justify-between mb-6">
                <div>
                  <h2 className="text-lg font-semibold text-slate-100">
                    Latest scenario runs
                  </h2>
                  <p className="text-sm text-slate-300/80 mt-1.5 leading-relaxed">
                    Последние 100 прогонов с выбранными плейбуками.
                  </p>
                </div>
              </div>

              <div className="overflow-x-auto flex-1">
                <table className="min-w-full text-sm text-left text-white/80">
                  <thead>
                    <tr className="text-xs uppercase tracking-wide text-white/40 border-b border-white/10">
                      <th className="py-3 pr-4 font-medium">Scenario</th>
                      <th className="py-3 pr-4 font-medium">Iter</th>
                      <th className="py-3 pr-4 font-medium">Mode</th>
                      <th className="py-3 pr-4 font-medium">Playbook</th>
                      <th className="py-3 pr-4 font-medium">MTTR (min)</th>
                      <th className="py-3 pr-4 font-medium">Detected</th>
                      <th className="py-3 pr-4 font-medium">Remediated</th>
                      <th className="py-3 pr-2 text-right font-medium">
                        Status
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {runs.length === 0 ? (
                      <tr>
                        <td
                          colSpan={8}
                          className="py-6 text-center text-white/60"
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
                          <td className="py-4 pr-4 font-mono text-xs text-emerald-300 tracking-wide">
                            {run.scenario_id}
                          </td>
                          <td className="py-4 pr-4 text-white/90">
                            {run.iteration}
                          </td>
                          <td className="py-4 pr-4 text-xs text-white/70">
                            {run.mode || '—'}
                          </td>
                          <td className="py-4 pr-4 text-xs text-white/70">
                            {run.playbook || '—'}
                          </td>
                          <td className="py-4 pr-4 text-white/90">
                            {run.mttr_minutes != null
                              ? run.mttr_minutes.toFixed(1)
                              : '—'}
                          </td>
                          <td className="py-4 pr-4 text-xs text-white/60 whitespace-nowrap">
                            {formatTime(run.detected_at)}
                          </td>
                          <td className="py-4 pr-4 text-xs text-white/60 whitespace-nowrap">
                            {formatTime(run.remediated_at)}
                          </td>
                          <td className="py-4 pr-2 text-right">
                            <span
                              className={`px-3 py-1 rounded-full text-[11px] font-mono font-medium border ${
                                run.success
                                  ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40'
                                  : 'bg-rose-500/15 text-rose-300 border-rose-500/40'
                              }`}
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
          </section>
        )}
      </div>
    </div>
  );
}

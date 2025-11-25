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
    <div className="min-h-screen gradient-bg-warm p-10">
      <Toaster position="top-right" />

      <div className="max-w-6xl mx-auto space-y-8">
        {/* Back */}
        <div>
          <Link
            href="/aiops/incidents"
            className="glass-interactive inline-flex items-center px-6 py-3 rounded-2xl text-white font-medium space-x-2 hover:scale-105 transition-transform"
          >
            <ArrowLeft size={20} />
            <span>Back to AIOps</span>
          </Link>
        </div>

        {/* Header */}
        <section className="glass-card rounded-[26px] px-8 py-7 flex items-center justify-between">
          <div className="flex items-center gap-4">
            <div className="h-12 w-12 rounded-[24px] bg-gradient-to-br from-emerald-400 via-cyan-500 to-indigo-500 flex items-center justify-center shadow-lg shadow-emerald-500/40">
              <Activity className="text-white" size={24} />
            </div>
            <div>
              <h1 className="text-3xl font-semibold text-white">
                Evaluation & Scenarios Benchmark
              </h1>
              <p className="text-sm text-white/70 mt-1">
                MTTR и уровень успеха авто‑ремедиаций по сценариям нагрузок.
              </p>
            </div>
          </div>
        </section>

        {loading ? (
          <div className="glass-card rounded-[26px] px-8 py-10 flex items-center justify-center text-white/70 text-sm">
            <div className="animate-spin w-6 h-6 border-2 border-white/30 border-t-white rounded-full mr-3" />
            <span>Loading incident analysis...</span>
          </div>
        ) : (
          <section className="grid grid-cols-1 lg:grid-cols-3 gap-7">
            {/* Summary per scenario */}
            <div className="glass-card rounded-[26px] px-6 pt-6 pb-5 lg:col-span-1 overflow-hidden">
              <div className="flex items-center justify-between mb-4">
                <div>
                  <h2 className="text-sm font-semibold text-slate-100">
                    Scenario MTTR &amp; Success
                  </h2>
                  <p className="text-xs text-slate-300/80 mt-1 leading-relaxed">
                    Среднее время восстановления и доля успешных прогонов.
                  </p>
                </div>
                <Clock className="text-sky-300" size={18} />
              </div>

              <div className="overflow-x-auto pb-2">
                <table className="min-w-full text-xs text-left text-white/80">
                  <thead>
                    <tr className="text-[11px] uppercase tracking-wide text-white/40 border-b border-white/10">
                      <th className="py-2.5 pr-4">Scenario</th>
                      <th className="py-2.5 pr-4 text-right">Runs</th>
                      <th className="py-2.5 pr-4 text-right">
                        Avg MTTR (min)
                      </th>
                      <th className="py-2.5 pr-1 text-right">Success</th>
                    </tr>
                  </thead>
                  <tbody>
                    {summary.length === 0 ? (
                      <tr>
                        <td
                          colSpan={4}
                          className="py-4 text-center text-white/60"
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
                          <td className="py-3 pr-4 font-mono text-[11px] text-emerald-300">
                            {item.scenario_id}
                          </td>
                          <td className="py-3 pr-4 text-right">
                            {item.runs}
                          </td>
                          <td className="py-3 pr-4 text-right">
                            {item.avg_mttr_minutes.toFixed(1)}
                          </td>
                          <td className="py-3 pr-1 text-right">
                            <span
                              className={`px-2.5 py-1.5 rounded-full text-[10px] font-mono border ${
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
            <div className="glass-card rounded-[26px] px-6 pt-6 pb-5 lg:col-span-2 overflow-hidden">
              <div className="flex items-center justify-between mb-4">
                <div>
                  <h2 className="text-sm font-semibold text-slate-100">
                    Latest scenario runs
                  </h2>
                  <p className="text-xs text-slate-300/80 mt-1 leading-relaxed">
                    Последние 100 прогонов с выбранными плейбуками.
                  </p>
                </div>
              </div>

              <div className="overflow-x-auto pb-2">
                <table className="min-w-full text-xs text-left text-white/80">
                  <thead>
                    <tr className="text-[11px] uppercase tracking-wide text-white/40 border-b border-white/10">
                      <th className="py-2.5 pr-4">Scenario</th>
                      <th className="py-2.5 pr-4">Iter</th>
                      <th className="py-2.5 pr-4">Mode</th>
                      <th className="py-2.5 pr-4">Playbook</th>
                      <th className="py-2.5 pr-4">MTTR (min)</th>
                      <th className="py-2.5 pr-4">Detected</th>
                      <th className="py-2.5 pr-4">Remediated</th>
                      <th className="py-2.5 pr-2 text-right">Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {runs.length === 0 ? (
                      <tr>
                        <td
                          colSpan={8}
                          className="py-4 text-center text-white/60"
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
                          <td className="py-3 pr-4 font-mono text-[11px] text-emerald-300">
                            {run.scenario_id}
                          </td>
                          <td className="py-3 pr-4">{run.iteration}</td>
                          <td className="py-3 pr-4 text-[11px]">
                            {run.mode || '—'}
                          </td>
                          <td className="py-3 pr-4 text-[11px]">
                            {run.playbook || '—'}
                          </td>
                          <td className="py-3 pr-4">
                            {run.mttr_minutes != null
                              ? run.mttr_minutes.toFixed(1)
                              : '—'}
                          </td>
                          <td className="py-3 pr-4">
                            {formatTime(run.detected_at)}
                          </td>
                          <td className="py-3 pr-4">
                            {formatTime(run.remediated_at)}
                          </td>
                          <td className="py-3 pr-2 text-right">
                            <span
                              className={`px-2.5 py-1.5 rounded-full text-[10px] font-mono border ${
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

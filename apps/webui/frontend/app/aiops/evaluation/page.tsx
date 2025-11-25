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
    <div className="min-h-screen gradient-bg-warm p-16">
      <Toaster position="top-right" />

      <div className="max-w-7xl mx-auto space-y-12">
        {/* Back */}
        <div>
          <Link
            href="/aiops/incidents"
            className="glass-interactive inline-flex items-center px-8 py-4 rounded-3xl text-white font-medium space-x-3 hover:scale-105 transition-transform backdrop-blur-xl bg-white/5 border border-white/10 shadow-2xl"
          >
            <ArrowLeft size={22} />
            <span>Back to AIOps</span>
          </Link>
        </div>

        {/* Header */}
        <section className="glass-card rounded-[40px] px-12 py-10 flex items-center justify-between">
          <div className="flex items-center gap-8">
            <div className="h-16 w-16 rounded-[32px] bg-gradient-to-br from-emerald-400 via-cyan-500 to-indigo-500 flex items-center justify-center shadow-2xl shadow-emerald-500/30 ring-1 ring-white/20">
              <Activity className="text-white" size={32} />
            </div>
            <div>
              <h1 className="text-4xl font-bold text-white tracking-tight drop-shadow-sm">
                Evaluation & Scenarios Benchmark
              </h1>
              <p className="text-lg text-white/60 mt-2 font-light">
                MTTR и уровень успеха авто‑ремедиаций по сценариям нагрузок.
              </p>
            </div>
          </div>
        </section>

        {loading ? (
          <div className="glass-card rounded-[40px] px-12 py-16 flex items-center justify-center text-white/60 text-lg font-medium">
            <div className="animate-spin w-8 h-8 border-[3px] border-white/20 border-t-white rounded-full mr-5" />
            <span>Loading incident analysis...</span>
          </div>
        ) : (
          <section className="grid grid-cols-1 lg:grid-cols-3 gap-12">
            {/* Summary per scenario */}
            <div className="glass-card rounded-[40px] p-10 lg:col-span-1 overflow-hidden flex flex-col shadow-2xl ring-1 ring-white/10">
              <div className="flex items-center justify-between mb-8">
                <div>
                  <h2 className="text-xl font-bold text-white tracking-wide">
                    Scenario MTTR
                  </h2>
                  <p className="text-sm text-white/50 mt-2 leading-relaxed font-light">
                    Среднее время восстановления и доля успешных прогонов.
                  </p>
                </div>
                <div className="bg-white/5 p-3 rounded-2xl backdrop-blur-md border border-white/5">
                  <Clock className="text-sky-300" size={24} />
                </div>
              </div>

              <div className="overflow-x-auto flex-1 -mx-4 px-4">
                <table className="min-w-full text-sm text-left text-white/80">
                  <thead>
                    <tr className="text-[11px] uppercase tracking-wider text-white/30 border-b border-white/5 font-semibold">
                      <th className="py-4 pr-6 pl-2">Scenario</th>
                      <th className="py-4 pr-6 text-right">Runs</th>
                      <th className="py-4 pr-6 text-right">Avg MTTR</th>
                      <th className="py-4 pr-2 text-right">Success</th>
                    </tr>
                  </thead>
                  <tbody>
                    {summary.length === 0 ? (
                      <tr>
                        <td
                          colSpan={4}
                          className="py-8 text-center text-white/40 font-light italic"
                        >
                          No evaluation runs yet.
                        </td>
                      </tr>
                    ) : (
                      summary.map((item) => (
                        <tr
                          key={item.scenario_id}
                          className="border-b border-white/5 last:border-0 hover:bg-white/[0.03] transition-colors group"
                        >
                          <td className="py-5 pl-2 pr-6 font-mono text-xs text-emerald-300 tracking-wide group-hover:text-emerald-200 transition-colors">
                            {item.scenario_id}
                          </td>
                          <td className="py-5 pr-6 text-right text-white/80 font-medium">
                            {item.runs}
                          </td>
                          <td className="py-5 pr-6 text-right text-white/80 font-medium">
                            {item.avg_mttr_minutes.toFixed(1)}
                          </td>
                          <td className="py-5 pr-2 text-right">
                            <span
                              className={`px-3.5 py-1.5 rounded-xl text-[11px] font-mono font-semibold tracking-wide shadow-sm backdrop-blur-md ${
                                item.success_rate >= 0.8
                                  ? 'bg-emerald-500/10 text-emerald-300 border border-emerald-500/20 shadow-emerald-500/5'
                                  : item.success_rate >= 0.5
                                  ? 'bg-amber-500/10 text-amber-300 border border-amber-500/20 shadow-amber-500/5'
                                  : 'bg-rose-500/10 text-rose-300 border border-rose-500/20 shadow-rose-500/5'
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
            <div className="glass-card rounded-[40px] p-10 lg:col-span-2 overflow-hidden flex flex-col shadow-2xl ring-1 ring-white/10">
              <div className="flex items-center justify-between mb-8">
                <div>
                  <h2 className="text-xl font-bold text-white tracking-wide">
                    Latest scenario runs
                  </h2>
                  <p className="text-sm text-white/50 mt-2 leading-relaxed font-light">
                    Последние 100 прогонов с выбранными плейбуками.
                  </p>
                </div>
              </div>

              <div className="overflow-x-auto flex-1 -mx-4 px-4">
                <table className="min-w-full text-sm text-left text-white/80">
                  <thead>
                    <tr className="text-[11px] uppercase tracking-wider text-white/30 border-b border-white/5 font-semibold">
                      <th className="py-4 pr-6 pl-2">Scenario</th>
                      <th className="py-4 pr-6">Iter</th>
                      <th className="py-4 pr-6">Mode</th>
                      <th className="py-4 pr-6">Playbook</th>
                      <th className="py-4 pr-6">MTTR (min)</th>
                      <th className="py-4 pr-6">Detected</th>
                      <th className="py-4 pr-6">Remediated</th>
                      <th className="py-4 pr-2 text-right">Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {runs.length === 0 ? (
                      <tr>
                        <td
                          colSpan={8}
                          className="py-8 text-center text-white/40 font-light italic"
                        >
                          No scenario runs recorded.
                        </td>
                      </tr>
                    ) : (
                      runs.map((run, idx) => (
                        <tr
                          key={`${run.scenario_id}-${run.iteration}-${idx}`}
                          className="border-b border-white/5 last:border-0 hover:bg-white/[0.03] transition-colors group"
                        >
                          <td className="py-5 pl-2 pr-6 font-mono text-xs text-emerald-300 tracking-wide group-hover:text-emerald-200 transition-colors">
                            {run.scenario_id}
                          </td>
                          <td className="py-5 pr-6 text-white/80 font-medium">
                            {run.iteration}
                          </td>
                          <td className="py-5 pr-6 text-xs text-white/50 font-medium">
                            {run.mode || '—'}
                          </td>
                          <td className="py-5 pr-6 text-xs text-white/50 font-medium">
                            {run.playbook || '—'}
                          </td>
                          <td className="py-5 pr-6 text-white/80 font-medium">
                            {run.mttr_minutes != null
                              ? run.mttr_minutes.toFixed(1)
                              : '—'}
                          </td>
                          <td className="py-5 pr-6 text-xs text-white/40 whitespace-nowrap font-light">
                            {formatTime(run.detected_at)}
                          </td>
                          <td className="py-5 pr-6 text-xs text-white/40 whitespace-nowrap font-light">
                            {formatTime(run.remediated_at)}
                          </td>
                          <td className="py-5 pr-2 text-right">
                            <span
                              className={`px-3.5 py-1.5 rounded-xl text-[11px] font-mono font-semibold tracking-wide shadow-sm backdrop-blur-md ${
                                run.success
                                  ? 'bg-emerald-500/10 text-emerald-300 border border-emerald-500/20 shadow-emerald-500/5'
                                  : 'bg-rose-500/10 text-rose-300 border border-rose-500/20 shadow-rose-500/5'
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

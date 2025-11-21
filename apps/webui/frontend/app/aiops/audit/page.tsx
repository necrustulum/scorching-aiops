// apps/webui/frontend/app/aiops/audit/page.tsx
'use client';

import React, { useEffect, useState } from 'react';
import { Toaster, toast } from 'react-hot-toast';
import { Shield, ArrowLeft, Filter, AlertCircle } from 'lucide-react';
import { useRouter } from 'next/navigation';

interface AuditLogEntry {
  timestamp: string;
  incidentid: string;
  actor: string;
  action: string;
  target: string;
  status: string;
  details: string;
}

export default function AuditTrailPage() {
  const router = useRouter();
  const [logs, setLogs] = useState<AuditLogEntry[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [limit, setLimit] = useState<number>(100);

  useEffect(() => {
    const load = async () => {
      setLoading(true);
      try {
        const res = await fetch(`/api/audit-logs?limit=${limit}`, { cache: 'no-store' });
        const data: AuditLogEntry[] = await res.json();
        if (!res.ok) {
          throw new Error((data as any).detail || 'Failed to load audit logs');
        }
        setLogs(data);
      } catch (e) {
        console.error(e);
        toast.error('Failed to load audit logs');
      } finally {
        setLoading(false);
      }
    };

    load().catch(console.error);
  }, [limit]);

  return (
    <div className="min-h-screen gradient-bg-warm p-8">
      <Toaster />
      <div className="max-w-6xl mx-auto space-y-6">
        {/* Back Button */}
        <button
          onClick={() => router.back()}
          className="glass-interactive px-6 py-3 rounded-2xl text-white font-medium flex items-center space-x-2 hover:scale-105 transition-transform"
        >
          <ArrowLeft size={20} />
          <span>Back</span>
        </button>

        {/* Header */}
        <section className="glass-strong p-7 rounded-3xl flex items-center justify-between">
          <div className="flex items-center gap-4">
            <div className="h-11 w-11 rounded-3xl bg-gradient-to-br from-sky-400 via-indigo-500 to-purple-500 flex items-center justify-center shadow-lg shadow-indigo-500/40">
              <Shield size={22} className="text-white" />
            </div>
            <div>
              <h1 className="text-2xl font-semibold text-white">Audit Trail</h1>
              <p className="text-sm text-white/60 mt-1">
                All remediation and AIOps actions recorded from controllers and agents.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-3">
            <Filter size={16} className="text-white/50" />
            <select
              className="bg-black/40 border border-white/15 rounded-xl text-xs text-white/90 px-3 py-1 focus:outline-none focus:ring-1 focus:ring-indigo-500"
              value={limit}
              onChange={(e) => setLimit(Number(e.target.value))}
            >
              <option value={50}>Last 50</option>
              <option value={100}>Last 100</option>
              <option value={200}>Last 200</option>
            </select>
          </div>
        </section>

        {/* Table */}
        <section className="glass-card rounded-3xl p-6 overflow-hidden">
          {loading ? (
            <div className="flex items-center justify-center py-10 text-white/70 text-sm">
              <div className="animate-spin w-5 h-5 border-2 border-white/30 border-t-white rounded-full mr-3" />
              <span>Loading audit events…</span>
            </div>
          ) : logs.length === 0 ? (
            <div className="flex items-center justify-center py-10 text-white/60 text-sm gap-2">
              <AlertCircle className="text-yellow-400" size={16} />
              <span>No audit events yet.</span>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="min-w-full text-xs text-left text-white/80">
                <thead>
                  <tr className="text-[11px] uppercase tracking-wide text-white/40 border-b border-white/10">
                    <th className="py-2 pr-4">Time</th>
                    <th className="py-2 pr-4">Incident</th>
                    <th className="py-2 pr-4">Actor</th>
                    <th className="py-2 pr-4">Action</th>
                    <th className="py-2 pr-4">Target</th>
                    <th className="py-2 pr-4">Status</th>
                    <th className="py-2 pr-4">Details</th>
                  </tr>
                </thead>
                <tbody>
                  {logs.map((log) => (
                    <tr
                      key={`${log.timestamp}-${log.incidentid}-${log.action}`}
                      className="border-b border-white/5 last:border-0 hover:bg-white/5 transition-colors"
                    >
                      <td className="py-2 pr-4 text-white/70">
                        {new Date(log.timestamp).toLocaleString()}
                      </td>
                      <td className="py-2 pr-4 font-mono text-[11px] text-emerald-300">
                        {log.incidentid || '—'}
                      </td>
                      <td className="py-2 pr-4">{log.actor}</td>
                      <td className="py-2 pr-4">{log.action}</td>
                      <td className="py-2 pr-4">{log.target}</td>
                      <td className="py-2 pr-4">
                        <span
                          className={`px-2 py-1 rounded-full text-[10px] font-mono ${
                            log.status === 'success'
                              ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/50'
                              : log.status === 'failed'
                              ? 'bg-red-500/20 text-red-300 border border-red-500/50'
                              : 'bg-slate-500/20 text-slate-200 border border-slate-400/40'
                          }`}
                        >
                          {log.status.toUpperCase()}
                        </span>
                      </td>
                      <td className="py-2 pr-4 max-w-xs">
                        <p className="text-[11px] text-white/70 whitespace-pre-wrap">
                          {log.details}
                        </p>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}

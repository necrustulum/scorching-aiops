'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { Toaster, toast } from 'react-hot-toast';
import { ArrowLeft, Shield, Check } from 'lucide-react';

interface AuditLog {
  timestamp: string;
  action: string;
  user: string;
  target: string;
  status?: string;
  details?: string;
}

export default function AuditTrailPage() {
  const [logs, setLogs] = useState<AuditLog[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const load = async () => {
      try {
        const res = await fetch('/api/audit-logs?limit=100', {
          cache: 'no-store',
        });
        const data = await res.json();

        if (!res.ok) {
          throw new Error(data?.detail || 'Failed to load');
        }

        setLogs(Array.isArray(data) ? data : []);
      } catch (e: any) {
        console.error(e);
        toast.error(e?.message || 'Failed to load audit logs');
      } finally {
        setLoading(false);
      }
    };

    load().catch(console.error);
  }, []);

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
          <span>Back</span>
        </Link>

        <div className="flex items-center" style={{ gap: '1rem' }}>
          <div
            className="rounded-28px bg-gradient-to-br from-indigo-400 via-purple-500 to-indigo-600 flex items-center justify-center shadow-xl shadow-indigo-500/40"
            style={{ height: '56px', width: '56px' }}
          >
            <Shield className="text-white" size={28} strokeWidth={1.5} />
          </div>
          <div>
            <h1
              className="text-4xl font-bold text-white tracking-tight"
              style={{ marginBottom: '0.5rem' }}
            >
              Audit Trail
            </h1>
            <p className="text-white/60 text-base">
              All remediation and AIOps actions recorded from controllers and
              agents.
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
          <p className="text-white text-lg">Loading audit logs...</p>
        </div>
      ) : logs.length === 0 ? (
        <div
          className="glass-card rounded-28px text-center"
          style={{ padding: '5rem 2.5rem' }}
        >
          <Check
            className="w-24 h-24 text-amber-400 mx-auto"
            strokeWidth={1.5}
            style={{ marginBottom: '2rem' }}
          />
          <p
            className="text-3xl font-semibold text-white"
            style={{ marginBottom: '1rem' }}
          >
            No audit events yet.
          </p>
          <p className="text-white/50 text-lg">
            System will record all remediation actions here.
          </p>
        </div>
      ) : (
        <div className="glass-card rounded-28px" style={{ padding: '2rem' }}>
          <div className="overflow-x-auto">
            <table className="min-w-full text-sm text-left text-white/80">
              <thead>
                <tr className="text-xs uppercase tracking-wide text-white/40 border-b border-white/10">
                  <th style={{ padding: '0.75rem 1rem 0.75rem 0' }}>
                    Timestamp
                  </th>
                  <th style={{ padding: '0.75rem 1rem 0.75rem 0' }}>Action</th>
                  <th style={{ padding: '0.75rem 1rem 0.75rem 0' }}>User</th>
                  <th style={{ padding: '0.75rem 1rem 0.75rem 0' }}>Target</th>
                  <th style={{ padding: '0.75rem 1rem 0.75rem 0' }}>Status</th>
                  <th style={{ padding: '0.75rem 0 0.75rem 0' }}>Details</th>
                </tr>
              </thead>
              <tbody>
                {logs.map((log, idx) => (
                  <tr
                    key={idx}
                    className="border-b border-white/5 last:border-0 hover:bg-white/5 transition-colors"
                  >
                    <td
                      className="font-mono text-xs text-white/70 whitespace-nowrap"
                      style={{ padding: '1rem 1rem 1rem 0' }}
                    >
                      {new Date(log.timestamp).toLocaleString()}
                    </td>
                    <td
                      className="text-white/90"
                      style={{ padding: '1rem 1rem 1rem 0' }}
                    >
                      {log.action}
                    </td>
                    <td
                      className="text-white/70"
                      style={{ padding: '1rem 1rem 1rem 0' }}
                    >
                      {log.user}
                    </td>
                    <td
                      className="font-mono text-xs text-emerald-300"
                      style={{ padding: '1rem 1rem 1rem 0' }}
                    >
                      {log.target}
                    </td>
                    <td style={{ padding: '1rem 1rem 1rem 0' }}>
                      {log.status && (
                        <span
                          className={`rounded-full text-xs font-mono font-medium border ${
                            log.status.toLowerCase() === 'success'
                              ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40'
                              : log.status.toLowerCase() === 'failed'
                              ? 'bg-rose-500/15 text-rose-300 border-rose-500/40'
                              : 'bg-amber-500/15 text-amber-300 border-amber-500/40'
                          }`}
                          style={{ padding: '0.375rem 0.75rem' }}
                        >
                          {log.status.toUpperCase()}
                        </span>
                      )}
                    </td>
                    <td
                      className="text-xs text-white/60"
                      style={{ padding: '1rem 0 1rem 0' }}
                    >
                      {log.details || '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </>
  );
}

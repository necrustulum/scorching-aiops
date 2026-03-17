'use client'

import React, { useEffect, useState } from 'react'
import Link from 'next/link'
import { Toaster, toast } from 'react-hot-toast'
import { ArrowLeft, GitBranch, FileCode, CheckCircle, XCircle } from 'lucide-react'

interface DevInfraStatus {
  git_repo: string
  current_branch: string
  pending_changes: number
  last_commit?: string | null
}

interface ApiErrorResponse {
  detail?: string
}

export default function DevInfraPage() {
  const [status, setStatus] = useState<DevInfraStatus | null>(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    const load = async () => {
      try {
        const res = await fetch('/api/devinfra/status', { cache: 'no-store' })
        const data = (await res.json()) as DevInfraStatus | ApiErrorResponse

        if (!res.ok) {
          throw new Error((data as ApiErrorResponse).detail || 'Failed to load')
        }

        setStatus(data as DevInfraStatus)
      } catch (e) {
        const message = e instanceof Error ? e.message : 'Failed to load DevInfra status'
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
            className="flex items-center justify-center rounded-28px bg-gradient-to-br from-green-400 via-emerald-500 to-teal-600 shadow-xl shadow-green-500/40"
            style={{ height: '56px', width: '56px' }}
          >
            <GitBranch className="text-white" size={28} strokeWidth={1.5} />
          </div>
          <div>
            <h1
              className="text-4xl font-bold tracking-tight text-white"
              style={{ marginBottom: '0.5rem' }}
            >
              DevInfra GitOps
            </h1>
            <p className="text-base text-white/60">
              Infrastructure-as-Code management with AI-driven remediation plans.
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
          <p className="text-lg text-white">Loading DevInfra status...</p>
        </div>
      ) : status ? (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          {/* Git Repository */}
          <div className="glass-card rounded-28px" style={{ padding: '2rem' }}>
            <div className="flex items-center gap-2" style={{ marginBottom: '1.5rem' }}>
              <FileCode className="h-5 w-5 text-emerald-400" />
              <h2 className="text-lg font-semibold text-white">Repository Status</h2>
            </div>

            <div className="space-y-3">
              <div>
                <p className="mb-1 text-sm text-white/60">Repository</p>
                <p className="font-mono text-sm text-white">{status.git_repo}</p>
              </div>

              <div>
                <p className="mb-1 text-sm text-white/60">Current Branch</p>
                <p className="font-mono text-sm text-white">{status.current_branch}</p>
              </div>

              <div>
                <p className="mb-1 text-sm text-white/60">Pending Changes</p>
                <div className="flex items-center gap-2">
                  {status.pending_changes === 0 ? (
                    <>
                      <CheckCircle size={16} className="text-emerald-400" />
                      <span className="font-semibold text-emerald-400">No pending changes</span>
                    </>
                  ) : (
                    <>
                      <XCircle size={16} className="text-amber-400" />
                      <span className="font-semibold text-amber-400">
                        {status.pending_changes} pending
                      </span>
                    </>
                  )}
                </div>
              </div>

              {status.last_commit && (
                <div>
                  <p className="mb-1 text-sm text-white/60">Last Commit</p>
                  <p className="font-mono text-xs text-white/80">{status.last_commit}</p>
                </div>
              )}
            </div>
          </div>

          {/* Information */}
          <div className="glass-card rounded-28px" style={{ padding: '2rem' }}>
            <h2 className="text-lg font-semibold text-white" style={{ marginBottom: '1.5rem' }}>
              How DevInfra Works
            </h2>

            <ul className="space-y-2 text-sm text-white/70">
              <li className="flex items-start gap-2">
                <span className="text-emerald-400">•</span>
                <span>Monitors infrastructure configuration in Git repository</span>
              </li>
              <li className="flex items-start gap-2">
                <span className="text-emerald-400">•</span>
                <span>AI generates remediation plans based on incident analysis</span>
              </li>
              <li className="flex items-start gap-2">
                <span className="text-emerald-400">•</span>
                <span>Creates feature branches with proposed infrastructure changes</span>
              </li>
              <li className="flex items-start gap-2">
                <span className="text-emerald-400">•</span>
                <span>Validates changes via dry-run before applying</span>
              </li>
              <li className="flex items-start gap-2">
                <span className="text-emerald-400">•</span>
                <span>Tracks results and rollback capabilities</span>
              </li>
            </ul>
          </div>
        </div>
      ) : (
        <div className="glass-card rounded-28px text-center" style={{ padding: '5rem 2.5rem' }}>
          <GitBranch
            className="mx-auto h-24 w-24 text-amber-400"
            strokeWidth={1.5}
            style={{ marginBottom: '2rem' }}
          />
          <p className="text-3xl font-semibold text-white" style={{ marginBottom: '1rem' }}>
            DevInfra Not Configured
          </p>
          <p className="text-lg text-white/50">
            Configure Git repository to enable DevInfra features.
          </p>
        </div>
      )}

      {/* AI Agent Launch */}
      <section
        className="glass-card"
        style={{
          marginTop: '2rem',
          borderRadius: '24px',
          padding: '2rem 2.5rem',
          background: 'linear-gradient(135deg, rgba(99,102,241,0.12) 0%, rgba(6,182,212,0.08) 100%)',
          border: '1px solid rgba(99,102,241,0.2)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
        }}
      >
        <div>
          <h3 className="text-xl font-bold text-white" style={{ marginBottom: '0.5rem' }}>
            🤖 AIOps AI Agent
          </h3>
          <p className="text-sm text-white/60">
            Chat with AI to observe, analyze, plan and apply changes to your Kubernetes cluster in real-time.
          </p>
        </div>
        <Link
          href="/devinfra/live"
          style={{
            background: 'linear-gradient(135deg, #6366f1, #4f46e5)',
            color: 'white',
            padding: '12px 28px',
            borderRadius: '14px',
            fontWeight: 600,
            fontSize: '14px',
            textDecoration: 'none',
            whiteSpace: 'nowrap',
            transition: 'all 200ms',
            boxShadow: '0 4px 20px rgba(99,102,241,0.3)',
          }}
        >
          ▶ Launch Agent
        </Link>
      </section>
    </>
  )
}



import './globals.css';
import type { Metadata } from 'next';
import { Inter } from 'next/font/google';
import Link from 'next/link';
import {
  LayoutDashboard,
  Terminal,
  CheckSquare,
  Activity,
  Settings,
  BarChart3,
  Clock,
  FileText,
} from 'lucide-react';

const inter = Inter({ subsets: ['latin'] });

export const metadata: Metadata = {
  title: 'AIOps Platform',
  description: 'Autonomous Infrastructure Operations with AI',
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en">
      <body className={inter.className}>
        <div className="flex h-screen bg-black overflow-hidden">
          {/* Sidebar - Apple Liquid Glass Style */}
          <aside
            style={{
              width: '280px',
              background:
                'linear-gradient(180deg, rgba(255,255,255,0.08) 0%, rgba(255,255,255,0.03) 100%)',
              backdropFilter: 'blur(40px) saturate(180%)',
              WebkitBackdropFilter: 'blur(40px) saturate(180%)',
              borderRight: '1px solid rgba(255,255,255,0.08)',
              boxShadow:
                '0 8px 32px rgba(0,0,0,0.4), inset 0 1px 0 rgba(255,255,255,0.05)',
              display: 'flex',
              flexDirection: 'column',
              flexShrink: 0,
            }}
          >
            {/* Header */}
            <div
              style={{
                padding: '2rem 1.5rem',
                borderBottom: '1px solid rgba(255,255,255,0.06)',
              }}
            >
              <h1
                className="text-2xl font-bold tracking-tight flex items-center text-white"
                style={{ gap: '0.75rem', marginBottom: '0.5rem' }}
              >
                <Activity className="text-indigo-400" size={28} />
                AIOps Platform
              </h1>
              <p className="text-xs text-white/50">Enterprise Edition</p>
            </div>

            {/* Navigation */}
            <nav
              style={{
                flex: 1,
                padding: '1.5rem 1rem',
                display: 'flex',
                flexDirection: 'column',
                gap: '0.5rem',
              }}
            >
              {/* High-level overview */}
              <NavItem
                href="/"
                icon={<LayoutDashboard size={20} />}
                label="Dashboard"
              />

              {/* AIOps / Incidents */}
              <NavItem
                href="/aiops/incidents"
                icon={<Activity size={20} />}
                label="AIOps Incidents"
              />
              <NavItem
                href="/metrics"
                icon={<BarChart3 size={20} />}
                label="Metrics & SLOs"
              />
              <NavItem
                href="/aiops/evaluation"
                icon={<Clock size={20} />}
                label="Evaluation (Scenarios)"
              />
              <NavItem
                href="/aiops/audit"
                icon={<FileText size={20} />}
                label="Audit & History"
              />

              {/* Workflow / governance */}
              <NavItem
                href="/approvals"
                icon={<CheckSquare size={20} />}
                label="Approvals"
              />

              {/* DevInfra / Settings */}
              <NavItem
                href="/devinfra"
                icon={<Terminal size={20} />}
                label="DevInfra Agent"
              />
              <NavItem
                href="/settings"
                icon={<Settings size={20} />}
                label="Settings"
              />
            </nav>

            {/* Footer */}
            <div
              style={{
                padding: '1.5rem',
                borderTop: '1px solid rgba(255,255,255,0.06)',
                textAlign: 'center',
              }}
            >
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: '0.5rem',
                  marginBottom: '0.75rem',
                }}
              >
                <div
                  style={{
                    width: '8px',
                    height: '8px',
                    borderRadius: '50%',
                    background: '#10b981',
                    boxShadow: '0 0 8px rgba(16,185,129,0.6)',
                    animation:
                      'pulse 2s cubic-bezier(0.4, 0, 0.6, 1) infinite',
                  }}
                />
                <span className="text-emerald-400 font-medium text-sm">
                  Operational
                </span>
              </div>
              <p className="text-zinc-600 text-xs">v1.1.0 • 2025</p>
            </div>
          </aside>

          {/* Main content */}
          <main className="flex-1 overflow-y-auto bg-black">
            <div className="w-full flex justify-center">
              <div
                className="w-full max-w-6xl"
                style={{ padding: '4rem 2.5rem 3rem 2.5rem' }}
              >
                {children}
              </div>
            </div>
          </main>
        </div>
      </body>
    </html>
  );
}

function NavItem({
  href,
  icon,
  label,
}: {
  href: string;
  icon: React.ReactNode;
  label: string;
}) {
  return (
    <Link
      href={href}
      className="nav-item-glass"
      style={{
        display: 'flex',
        alignItems: 'center',
        padding: '0.875rem 1.25rem',
        color: 'rgba(226, 232, 240, 0.7)',
        borderRadius: '16px',
        transition: 'all 200ms cubic-bezier(0.4, 0, 0.2, 1)',
        border: '1px solid transparent',
        textDecoration: 'none',
        position: 'relative',
        overflow: 'hidden',
      }}
    >
      <span
        className="nav-icon"
        style={{
          marginRight: '0.875rem',
          color: '#a5b4fc',
          transition: 'all 200ms',
        }}
      >
        {icon}
      </span>
      <span className="font-medium text-sm">{label}</span>
    </Link>
  );
}

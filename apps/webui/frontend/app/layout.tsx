import './globals.css';
import type { Metadata } from 'next';
import { Inter } from 'next/font/google';
import Link from 'next/link';
import { LayoutDashboard, Terminal, CheckSquare, Activity } from 'lucide-react';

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
          {/* Sidebar */}
          <aside className="w-72 bg-gradient-to-b from-zinc-950 via-zinc-900 to-zinc-950 border-r border-white/5 flex flex-col flex-shrink-0">
            <div className="p-8 border-b border-white/5">
              <h1 className="text-2xl font-bold tracking-tight flex items-center gap-3 text-white">
                <Activity className="text-indigo-400" size={28} />
                AIOps Platform
              </h1>
              <p className="text-xs text-white/50 mt-2">Enterprise Edition</p>
            </div>

            <nav className="flex-1 p-6 space-y-3">
              <NavItem href="/" icon={<LayoutDashboard size={20} />} label="Dashboard" />
              <NavItem href="/approvals" icon={<CheckSquare size={20} />} label="Approvals" />
              <NavItem href="/devinfra" icon={<Terminal size={20} />} label="DevInfra Agent" />
            </nav>

            <div className="p-6 border-t border-white/5 text-xs text-zinc-500 text-center space-y-2">
              <div className="flex items-center justify-center gap-2">
                <div className="w-2.5 h-2.5 rounded-full bg-green-500 animate-pulse" />
                <span className="text-green-400 font-medium text-sm">Operational</span>
              </div>
              <p className="text-zinc-600">v1.1.0 • 2025</p>
            </div>
          </aside>

          {/* Main content */}
          <main className="flex-1 overflow-y-auto bg-black">
            <div className="w-full flex justify-center">
              {/* ИМЕННО ЗДЕСЬ: большие отступы сверху/снизу + расстояние между секциями */}
              <div className="w-full max-w-6xl px-10 pt-16 pb-12 space-y-12">
                {children}
              </div>
            </div>
          </main>
        </div>
      </body>
    </html>
  );
}

function NavItem({ href, icon, label }: { href: string; icon: React.ReactNode; label: string }) {
  return (
    <Link
      href={href}
      className="flex items-center px-5 py-3 text-zinc-400 hover:bg-white/5 hover:text-white rounded-2xl transition-all border border-transparent hover:border-white/10"
    >
      <span className="mr-3 text-indigo-300">{icon}</span>
      <span className="font-medium text-sm">{label}</span>
    </Link>
  );
}

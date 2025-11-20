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
        <div className="flex h-screen bg-gray-900 overflow-hidden">
          {/* Sidebar */}
          <aside className="w-64 bg-gradient-to-b from-slate-900 to-slate-950 border-r border-white/10 flex flex-col flex-shrink-0">
            <div className="p-6 border-b border-white/10">
              <h1 className="text-xl font-bold tracking-tight flex items-center gap-2 text-white">
                <Activity className="text-blue-400" />
                AIOps Platform
              </h1>
              <p className="text-xs text-white/60 mt-1">Enterprise Edition</p>
            </div>
            
            <nav className="flex-1 p-4 space-y-2">
              <NavItem href="/" icon={<LayoutDashboard size={20} />} label="Dashboard" />
              <NavItem href="/approvals" icon={<CheckSquare size={20} />} label="Approvals" />
              <NavItem href="/devinfra" icon={<Terminal size={20} />} label="DevInfra Agent" />
            </nav>

            <div className="p-4 border-t border-white/10 text-xs text-slate-500 text-center">
              <div className="flex items-center justify-center gap-2 mb-2">
                <div className="w-2 h-2 rounded-full bg-green-500 animate-pulse" />
                <span className="text-green-400 font-medium">System Operational</span>
              </div>
              <p>v1.1.0 • 2025</p>
            </div>
          </aside>

          {/* Main Content */}
          <main className="flex-1 overflow-y-auto">
            <div className="p-8">
              {children}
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
      className="flex items-center px-4 py-3 text-slate-300 hover:bg-white/5 hover:text-white rounded-xl transition-all group border border-transparent hover:border-white/10"
    >
      <span className="mr-3 group-hover:text-blue-400 transition-colors">{icon}</span>
      <span className="font-medium">{label}</span>
    </Link>
  );
}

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
          {/* Sidebar - увеличил ширину */}
          <aside className="w-80 bg-gradient-to-b from-zinc-950 via-zinc-900 to-zinc-950 border-r border-white/5 flex flex-col flex-shrink-0">
            {/* Header с большими отступами */}
            <div className="p-10 border-b border-white/5">
              <h1 className="text-2xl font-bold tracking-tight flex items-center gap-3 text-white mb-2">
                <Activity className="text-indigo-400" size={32} />
                AIOps Platform
              </h1>
              <p className="text-sm text-white/50">Enterprise Edition</p>
            </div>
            
            {/* Навигация с большими отступами */}
            <nav className="flex-1 p-8 space-y-4">
              <NavItem href="/" icon={<LayoutDashboard size={22} />} label="Dashboard" />
              <NavItem href="/approvals" icon={<CheckSquare size={22} />} label="Approvals" />
              <NavItem href="/devinfra" icon={<Terminal size={22} />} label="DevInfra Agent" />
            </nav>

            {/* Footer */}
            <div className="p-8 border-t border-white/5 text-xs text-zinc-500 text-center space-y-3">
              <div className="flex items-center justify-center gap-2">
                <div className="w-2.5 h-2.5 rounded-full bg-green-500 animate-pulse" />
                <span className="text-green-400 font-medium text-sm">Operational</span>
              </div>
              <p className="text-zinc-600">v1.1.0 • 2025</p>
            </div>
          </aside>

          {/* Main Content - УВЕЛИЧЕННЫЙ PADDING! */}
          <main className="flex-1 overflow-y-auto bg-black relative z-10">
            <div className="container mx-auto px-16 py-16 max-w-[1600px]">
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
      className="flex items-center px-6 py-4 text-zinc-400 hover:bg-white/5 hover:text-white rounded-2xl transition-all duration-200 group border border-transparent hover:border-white/10"
    >
      <span className="mr-4 group-hover:text-indigo-400 transition-colors duration-200">{icon}</span>
      <span className="font-medium text-base">{label}</span>
    </Link>
  );
}

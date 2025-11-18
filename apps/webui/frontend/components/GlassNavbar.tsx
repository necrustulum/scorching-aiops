// apps/webui/frontend/components/GlassNavbar.tsx
"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import React, { useMemo } from "react";

type NavItem = {
  href: string;
  label: string;
  external?: boolean;
};

const navItems: NavItem[] = [
  { href: "/", label: "Обзор" },
  { href: "/aiops/incidents", label: "Инциденты" },
  { href: "/metrics", label: "Метрики" },
  { href: "/devinfra", label: "DevInfra" },
  { href: "http://localhost:3001", label: "Neo4j", external: true },
  { href: "http://localhost:8008", label: "Refact", external: true },
];

export const GlassNavbar: React.FC = () => {
  const pathname = usePathname();

  const isActive = useMemo(
    () => (href: string) =>
      href === "/"
        ? pathname === "/"
        : pathname?.startsWith(href ?? "") ?? false,
    [pathname],
  );

  return (
    <header className="mb-6">
      <nav className="glass-nav">
        {/* Лого */}
        <div className="flex items-center gap-3">
          <div className="relative h-9 w-9">
            <div className="absolute inset-0 rounded-2xl bg-gradient-to-br from-cyan-400 via-blue-500 to-violet-500 shadow-lg shadow-cyan-500/40 pulse-glow" />
          </div>
          <div className="flex flex-col">
            <span className="text-sm font-semibold tracking-wide text-slate-50">
              AIOps Platform
            </span>
            <span className="text-[10px] font-medium text-slate-400">
              Observability • RCA • AI
            </span>
          </div>
        </div>

        {/* Линки */}
        <div className="flex items-center gap-1">
          {navItems.map((item) =>
            item.external ? (
              <a
                key={item.href}
                href={item.href}
                target="_blank"
                rel="noreferrer"
                className="relative rounded-full px-4 py-2 text-sm font-medium text-slate-300 transition-all hover:bg-white/10 hover:text-slate-50"
              >
                {item.label}
              </a>
            ) : (
              <Link
                key={item.href}
                href={item.href}
                className={
                  isActive(item.href)
                    ? "relative rounded-full bg-gradient-to-br from-cyan-400/20 to-blue-500/20 px-4 py-2 text-sm font-semibold text-cyan-300 shadow-lg shadow-cyan-500/20 backdrop-blur-xl"
                    : "relative rounded-full px-4 py-2 text-sm font-medium text-slate-300 transition-all hover:bg-white/10 hover:text-slate-50"
                }
              >
                {item.label}
              </Link>
            ),
          )}
        </div>
      </nav>
    </header>
  );
};

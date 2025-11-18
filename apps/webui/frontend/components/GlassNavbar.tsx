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
  { href: "/devinfra", label: "DevInfra‑чат" },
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
    <header className="mb-4">
      <nav className="flex items-center justify-between gap-4 rounded-2xl border border-white/15 bg-white/10 bg-clip-padding px-4 py-2.5 shadow-lg shadow-slate-900/60 backdrop-blur-xl">
        <div className="flex items-center gap-3">
          <div className="h-8 w-8 rounded-2xl bg-[conic-gradient(from_180deg,_#22d3ee,_#38bdf8,_#a855f7,_#22c55e,_#22d3ee)] shadow-[0_0_32px_rgba(59,130,246,0.6)] animate-pulse" />
          <div className="flex flex-col">
            <span className="text-[13px] font-semibold tracking-[0.18em] uppercase text-slate-50">
              AIOps Platform
            </span>
            <span className="text-[11px] text-slate-300/80">
              Observability • RCA • Remediation • AI
            </span>
          </div>
        </div>

        <div className="flex items-center gap-1 text-[13px]">
          {navItems.map((item) =>
            item.external ? (
              <a
                key={item.href}
                href={item.href}
                target="_blank"
                rel="noreferrer"
                className="relative rounded-full px-3 py-1.5 text-slate-100/80 transition-colors hover:bg-white/15 hover:text-white"
              >
                {item.label}
              </a>
            ) : (
              <Link
                key={item.href}
                href={item.href}
                className={
                  isActive(item.href)
                    ? "relative rounded-full bg-white/25 px-3 py-1.5 text-slate-950 shadow-sm shadow-cyan-400/40"
                    : "relative rounded-full px-3 py-1.5 text-slate-100/80 transition-colors hover:bg-white/10 hover:text-white"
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

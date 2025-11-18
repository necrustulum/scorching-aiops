"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import React, { useMemo, useState } from "react";
import { Menu, X } from "lucide-react";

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
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const isActive = useMemo(
    () => (href: string) =>
      href === "/"
        ? pathname === "/"
        : pathname?.startsWith(href ?? "") ?? false,
    [pathname],
  );

  return (
    <header className="mb-6 w-full">
      <nav className="glass-nav relative">
        {/* Лого */}
        <div className="flex items-center gap-3">
          <div className="relative h-9 w-9">
            <div className="absolute inset-0 rounded-2xl bg-gradient-to-br from-cyan-400 via-blue-500 to-violet-500 shadow-lg shadow-cyan-500/40 pulse-glow" />
          </div>
          <div className="hidden sm:flex sm:flex-col">
            <span className="text-sm font-semibold tracking-wide text-slate-50">
              AIOps Platform
            </span>
            <span className="text-[10px] font-medium text-slate-400">
              Observability • RCA • AI
            </span>
          </div>
        </div>

        {/* Desktop navigation */}
        <div className="hidden items-center gap-1 lg:flex">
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

        {/* Mobile menu button */}
        <button
          className="lg:hidden rounded-lg p-2 text-slate-300 hover:bg-white/10 hover:text-slate-50 transition-colors"
          onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
          aria-label="Toggle menu"
        >
          {mobileMenuOpen ? <X size={24} /> : <Menu size={24} />}
        </button>

        {/* Mobile navigation */}
        {mobileMenuOpen && (
          <div className="absolute left-0 right-0 top-full mt-2 lg:hidden">
            <div className="glass-panel flex flex-col gap-2 p-4">
              {navItems.map((item) =>
                item.external ? (
                  <a
                    key={item.href}
                    href={item.href}
                    target="_blank"
                    rel="noreferrer"
                    className="rounded-lg px-4 py-2 text-sm font-medium text-slate-300 transition-all hover:bg-white/10 hover:text-slate-50"
                    onClick={() => setMobileMenuOpen(false)}
                  >
                    {item.label}
                  </a>
                ) : (
                  <Link
                    key={item.href}
                    href={item.href}
                    className={
                      isActive(item.href)
                        ? "rounded-lg bg-gradient-to-br from-cyan-400/20 to-blue-500/20 px-4 py-2 text-sm font-semibold text-cyan-300"
                        : "rounded-lg px-4 py-2 text-sm font-medium text-slate-300 transition-all hover:bg-white/10 hover:text-slate-50"
                    }
                    onClick={() => setMobileMenuOpen(false)}
                  >
                    {item.label}
                  </Link>
                ),
              )}
            </div>
          </div>
        )}
      </nav>
    </header>
  );
};

// apps/webui/frontend/components/GlassNavbar.tsx
"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import React, { useMemo, useState } from "react";
import { Menu, X, Settings } from "lucide-react"; // Добавил иконку Settings

type NavItem = {
  href: string;
  label: string;
  external?: boolean;
  icon?: React.ReactNode; // Опционально: иконка для меню
};

const navItems: NavItem[] = [
  { href: "/", label: "Обзор" },
  { href: "/aiops/incidents", label: "Инциденты" },
  { href: "/metrics", label: "Метрики" },
  { href: "/devinfra", label: "DevInfra" },
  // Добавляем пункт Settings
  { href: "/settings", label: "Настройки", icon: <Settings className="w-4 h-4" /> },
  { href: "http://localhost:3001", label: "Neo4j", external: true },
  { href: "http://localhost:8008", label: "Refact", external: true },
];

export const GlassNavbar: React.FC = () => {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);

  const isActive = useMemo(
    () => (href: string) =>
      href === "/"
        ? pathname === "/"
        : pathname?.startsWith(href ?? "") ?? false,
    [pathname],
  );

  return (
    <header className="mb-4 w-full">
      <nav className="glass-nav">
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
              Observability · RCA · AI
            </span>
          </div>
        </div>

        {/* Десктоп-меню */}
        <div className="hidden items-center gap-1 md:flex">
          {navItems.map((item) =>
            item.external ? (
              <a
                key={item.href}
                href={item.href}
                target="_blank"
                rel="noreferrer"
                className="rounded-full px-4 py-2 text-sm font-medium text-slate-300 transition-all hover:bg-white/10 hover:text-slate-50 flex items-center gap-2"
              >
                {item.label}
              </a>
            ) : (
              <Link
                key={item.href}
                href={item.href}
                className={
                  isActive(item.href)
                    ? "rounded-full bg-gradient-to-br from-cyan-400/20 to-blue-500/20 px-4 py-2 text-sm font-semibold text-cyan-300 shadow-lg shadow-cyan-500/20 backdrop-blur-xl flex items-center gap-2"
                    : "rounded-full px-4 py-2 text-sm font-medium text-slate-300 transition-all hover:bg-white/10 hover:text-slate-50 flex items-center gap-2"
                }
              >
                {/* Отображаем иконку, если она есть (для Settings например) */}
                {item.icon && item.icon}
                {item.label}
              </Link>
            ),
          )}
        </div>

        {/* Кнопка меню на мобилке */}
        <button
          type="button"
          className="md:hidden rounded-lg p-2 text-slate-300 transition-colors hover:bg-white/10 hover:text-slate-50"
          onClick={() => setOpen(!open)}
          aria-label="Открыть меню"
        >
          {open ? <X size={22} /> : <Menu size={22} />}
        </button>
      </nav>

      {/* Мобильное меню */}
      {open && (
        <div className="fixed inset-0 z-40 bg-slate-950/80 backdrop-blur-xl md:hidden">
          <div className="mx-auto mt-4 flex w-full max-w-6xl flex-col px-3">
            <div className="glass-nav justify-between">
              <div className="flex items-center gap-3">
                <div className="relative h-9 w-9">
                  <div className="absolute inset-0 rounded-2xl bg-gradient-to-br from-cyan-400 via-blue-500 to-violet-500 shadow-lg shadow-cyan-500/40" />
                </div>
                <div className="flex flex-col">
                  <span className="text-sm font-semibold tracking-wide text-slate-50">
                    AIOps Platform
                  </span>
                  <span className="text-[10px] font-medium text-slate-400">
                    Observability · RCA · AI
                  </span>
                </div>
              </div>
              <button
                type="button"
                className="rounded-lg p-2 text-slate-300 hover:bg-white/10 hover:text-slate-50"
                onClick={() => setOpen(false)}
                aria-label="Закрыть меню"
              >
                <X size={22} />
              </button>
            </div>

            <div className="mt-3 glass-panel flex flex-col gap-1">
              {navItems.map((item) =>
                item.external ? (
                  <a
                    key={item.href}
                    href={item.href}
                    target="_blank"
                    rel="noreferrer"
                    className="rounded-lg px-3 py-2 text-sm font-medium text-slate-200 transition-all hover:bg-white/10 hover:text-slate-50 flex items-center gap-2"
                    onClick={() => setOpen(false)}
                  >
                    {item.label}
                  </a>
                ) : (
                  <Link
                    key={item.href}
                    href={item.href}
                    className={
                      isActive(item.href)
                        ? "rounded-lg bg-gradient-to-br from-cyan-400/20 to-blue-500/20 px-3 py-2 text-sm font-semibold text-cyan-300 flex items-center gap-2"
                        : "rounded-lg px-3 py-2 text-sm font-medium text-slate-200 transition-all hover:bg-white/10 hover:text-slate-50 flex items-center gap-2"
                    }
                    onClick={() => setOpen(false)}
                  >
                    {item.icon && item.icon}
                    {item.label}
                  </Link>
                ),
              )}
            </div>
          </div>
        </div>
      )}
    </header>
  );
};

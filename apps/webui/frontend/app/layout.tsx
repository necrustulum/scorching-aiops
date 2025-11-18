// apps/webui/frontend/app/layout.tsx
import "./globals.css";
import type { Metadata } from "next";
import React from "react";
import { GlassNavbar } from "../components/GlassNavbar";

export const metadata: Metadata = {
  title: "AIOps Platform",
  description:
    "Разработка программного комплекса для анализа телеметрии и автоматизированного устранения инцидентов",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="ru" suppressHydrationWarning>
      <body className="min-h-screen bg-slate-950 text-slate-50">
        {/* Контейнер с правильными отступами для десктопа и мобильных */}
        <div className="mx-auto flex min-h-screen w-full max-w-7xl flex-col px-4 py-4 sm:px-6 lg:px-8">
          <GlassNavbar />
          <main className="mt-6 flex-1 w-full">{children}</main>
          
          {/* Футер (опционально) */}
          <footer className="mt-8 border-t border-white/10 py-4 text-center text-xs text-slate-400">
            AIOps Platform © 2025 | Kubernetes + Neo4j + eBPF + LLM
          </footer>
        </div>
      </body>
    </html>
  );
}

// apps/webui/frontend/app/layout.tsx (НОВАЯ ВЕРСИЯ)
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
      {/* фон и glow берём из globals.css, поэтому не задаём здесь bg-* */}
      <body className="min-h-screen text-slate-50">
        <div className="flex min-h-screen w-full flex-col">
          {/* Навбар тянется, контент центрируется по max-w-6xl */}
          <header className="w-full">
            <div className="mx-auto w-full max-w-6xl px-3 py-3 sm:px-4 md:px-6 lg:px-8">
              <GlassNavbar />
            </div>
          </header>

          <main className="flex-1 w-full">
            <div className="mx-auto w-full max-w-6xl px-3 pb-6 sm:px-4 md:px-6 lg:px-8">
              {children}
            </div>
          </main>

          <footer className="w-full border-t border-white/10">
            <div className="mx-auto w-full max-w-6xl px-3 py-3 text-center text-[11px] text-slate-400 sm:px-4 md:px-6 lg:px-8">
              AIOps Platform © 2025 · Kubernetes · Neo4j · eBPF · LLM
            </div>
          </footer>
        </div>
      </body>
    </html>
  );
}

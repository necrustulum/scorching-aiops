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
      <body className="min-h-screen text-slate-50">
        <div className="flex min-h-screen w-full flex-col">
          {/* Навбар с комфортными отступами от краёв */}
          <header className="w-full px-4 pt-4 pb-3 sm:px-8 sm:pt-6 lg:px-16 lg:pt-8">
            <GlassNavbar />
          </header>

          {/* Контентная область на всю ширину */}
          <main className="flex-1 w-full px-4 pb-8 pt-4 sm:px-8 sm:pt-6 lg:px-16 lg:pt-8">
            {children}
          </main>

          {/* Футер */}
          <footer className="w-full border-t border-white/10 px-4 py-4 text-center text-[11px] text-slate-400 sm:px-8 lg:px-16">
            AIOps Platform © 2025 · Kubernetes · Neo4j · eBPF · LLM
          </footer>
        </div>
      </body>
    </html>
  );
}

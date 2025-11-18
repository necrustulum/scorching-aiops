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
          {/* Навбар на всю ширину, только внутренние отступы */}
          <header className="w-full px-4 py-3 sm:px-6 lg:px-10">
            <GlassNavbar />
          </header>

          {/* Контент на всю ширину экрана */}
          <main className="flex-1 w-full px-4 pb-6 sm:px-6 lg:px-10">
            {children}
          </main>

          <footer className="w-full border-t border-white/10 px-4 py-3 text-center text-[11px] text-slate-400 sm:px-6 lg:px-10">
            AIOps Platform © 2025 · Kubernetes · Neo4j · eBPF · LLM
          </footer>
        </div>
      </body>
    </html>
  );
}

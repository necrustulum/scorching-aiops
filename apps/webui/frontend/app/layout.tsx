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
          <header className="w-full">
            <div className="mx-auto w-full max-w-6xl lg:max-w-7xl px-4 pt-5 pb-3 sm:px-8 sm:pt-7 lg:px-12 lg:pt-9">
              <GlassNavbar />
            </div>
          </header>

          <main className="flex-1 w-full">
            <div className="mx-auto w-full max-w-6xl lg:max-w-7xl px-4 pb-10 pt-4 sm:px-8 sm:pt-6 lg:px-12 lg:pt-8">
              {children}
            </div>
          </main>

          <footer className="w-full border-t border-white/10">
            <div className="mx-auto w-full max-w-6xl lg:max-w-7xl px-4 py-4 text-center text-[11px] text-slate-400 sm:px-8 lg:px-12">
              AIOps Platform © 2025 · Kubernetes · Neo4j · eBPF · LLM
            </div>
          </footer>
        </div>
      </body>
    </html>
  );
}

// apps/webui/frontend/app/layout.tsx
import type { Metadata } from "next";
import "../styles/globals.css";
import { GlassNavbar } from "../components/GlassNavbar";

export const metadata: Metadata = {
  title: "AIOps Platform",
  description:
    "AIOps-платформа: инциденты, метрики, безопасность, AI-чат для DevOps",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="ru" suppressHydrationWarning>
      <body className="min-h-screen bg-gradient-to-br from-slate-950 via-slate-900 to-slate-950 text-slate-50 antialiased">
        {/* Фоновые «огни» для эффекта liquid glass */}
        <div className="pointer-events-none fixed inset-0 -z-10">
          <div className="absolute -left-32 top-10 h-72 w-72 rounded-full bg-cyan-500/25 blur-3xl" />
          <div className="absolute right-0 top-1/3 h-80 w-80 rounded-full bg-violet-500/25 blur-3xl" />
          <div className="absolute -bottom-20 left-1/4 h-64 w-64 rounded-full bg-emerald-500/20 blur-3xl" />
        </div>

        <div className="mx-auto flex min-h-screen max-w-6xl flex-col px-4 py-6">
          <GlassNavbar />
          <main className="mt-6 flex-1 space-y-6">{children}</main>
        </div>
      </body>
    </html>
  );
}

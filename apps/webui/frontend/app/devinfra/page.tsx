"use client";

import React, { useState } from "react";
import axios from "axios";

type DevInfraResponse = {
  plan?: string;
  actions?: any[];
  summary?: string;
  raw?: any;
};

export default function DevInfraChatPage() {
  const [prompt, setPrompt] = useState(
    "Переконфигурируй deployment webui-frontend: добавь 2 реплики и увеличь лимит памяти до 1Gi."
  );
  const [dryRun, setDryRun] = useState(true);
  const [loadingPlan, setLoadingPlan] = useState(false);
  const [loadingApply, setLoadingApply] = useState(false);
  const [planResult, setPlanResult] = useState<DevInfraResponse | null>(null);
  const [applyResult, setApplyResult] = useState<DevInfraResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  const callPlan = async () => {
    setLoadingPlan(true);
    setError(null);
    setApplyResult(null);

    try {
      const res = await axios.post("/api/devinfra/plan", {
        description: prompt,
        dry_run: true,
      });
      setPlanResult({
        plan: JSON.stringify(res.data, null, 2),
      });
    } catch (e: any) {
      console.error(e);
      setPlanResult(null);
      setError(
        e?.response?.data?.detail ??
          "Не удалось получить план от DevInfra-агента."
      );
    } finally {
      setLoadingPlan(false);
    }
  };

  const callApply = async () => {
    setLoadingApply(true);
    setError(null);

    try {
      const res = await axios.post("/api/devinfra/apply", {
        description: prompt,
        dry_run: dryRun,
      });
      setApplyResult({
        plan: JSON.stringify(res.data, null, 2),
      });
    } catch (e: any) {
      console.error(e);
      setApplyResult(null);
      setError(
        e?.response?.data?.detail ??
          "Не удалось выполнить DevInfra-операцию."
      );
    } finally {
      setLoadingApply(false);
    }
  };

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-950 via-slate-900 to-slate-950 text-slate-50">
      <div className="pointer-events-none fixed inset-0 -z-10">
        <div className="absolute -left-32 top-10 h-72 w-72 rounded-full bg-cyan-500/25 blur-3xl" />
        <div className="absolute right-0 top-1/3 h-80 w-80 rounded-full bg-violet-500/25 blur-3xl" />
        <div className="absolute -bottom-24 left-1/4 h-64 w-64 rounded-full bg-emerald-500/20 blur-3xl" />
      </div>

      <div className="mx-auto max-w-6xl px-4 py-6">
        <div className="mb-6">
          <h1 className="text-3xl font-semibold tracking-tight">
            DevInfra‑чат
          </h1>
          <p className="mt-1 text-sm text-slate-200/80">
            Описывай изменения инфраструктуры на естественном языке: DevInfra
            сгенерирует план (kubectl/Helm/Kustomize) и при необходимости
            применит его к кластеру в режиме dry‑run или реально.
          </p>
        </div>

        <div className="grid gap-4 md:grid-cols-2">
          {/* Левая колонка: ввод и управление */}
          <div className="rounded-2xl border border-white/15 bg-white/10 p-4 shadow-xl shadow-slate-900/60 backdrop-blur-2xl flex flex-col gap-3">
            <label className="text-xs font-medium text-slate-200/90">
              Описание задачи для DevInfra
            </label>
            <textarea
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              rows={10}
              className="
                w-full resize-y rounded-2xl border border-slate-500/60
                bg-slate-950/80 px-3 py-2 text-sm text-slate-50
                shadow-inner shadow-slate-900/80 outline-none
              "
            />

            <div className="mt-1 flex flex-wrap items-center justify-between gap-3">
              <label className="flex items-center gap-2 text-xs text-slate-200/80">
                <input
                  type="checkbox"
                  checked={dryRun}
                  onChange={(e) => setDryRun(e.target.checked)}
                />
                <span>Dry run (без применения изменений)</span>
              </label>

              <div className="flex flex-wrap gap-2">
                <button
                  className="glass-button glass-button-secondary"
                  disabled={loadingPlan}
                  onClick={callPlan}
                >
                  {loadingPlan ? "Запрос плана..." : "Показать план"}
                </button>
                <button
                  className="glass-button"
                  disabled={loadingApply}
                  onClick={callApply}
                >
                  {loadingApply ? "Выполнение..." : "Применить"}
                </button>
              </div>
            </div>

            {error && (
              <div className="mt-2 rounded-xl border border-rose-400/70 bg-rose-900/50 px-3 py-2 text-xs text-rose-50">
                {error}
              </div>
            )}

            <p className="mt-1 text-[11px] text-slate-300/80">
              Запросы проксируются через `/api/devinfra/plan` и
              `/api/devinfra/apply` во внутренний DevInfra‑агент, развёрнутый в
              Kubernetes, что соответствует современным практикам
              GitOps/infra‑as‑code ассистентов. 
            </p>
          </div>

          {/* Правая колонка: результаты */}
          <div className="flex flex-col gap-4">
            <div className="rounded-2xl border border-white/15 bg-white/10 p-3 shadow-xl shadow-slate-900/60 backdrop-blur-2xl h-64 overflow-auto">
              <div className="mb-2 text-xs font-semibold text-slate-100">
                План изменений
              </div>
              <pre className="text-[11px] text-slate-200/85 whitespace-pre-wrap break-words">
                {planResult?.plan ??
                  "Нажми «Показать план», чтобы увидеть результат dry‑run из DevInfra‑агента."}
              </pre>
            </div>

            <div className="rounded-2xl border border-white/15 bg-white/10 p-3 shadow-xl shadow-slate-900/60 backdrop-blur-2xl h-56 overflow-auto">
              <div className="mb-2 text-xs font-semibold text-slate-100">
                Результат применения
              </div>
              <pre className="text-[11px] text-slate-200/85 whitespace-pre-wrap break-words">
                {applyResult?.plan ??
                  "Пока нет результата применения. Запусти «Применить» (можно с включённым dry‑run)."}
              </pre>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

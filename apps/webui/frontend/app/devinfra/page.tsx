"use client";

import React, { useState } from "react";
import axios from "axios";
import { GlassPanel } from "../../components/GlassPanel";

type DevInfraResponse = {
  plan?: string;
  actions?: any;
  summary?: string;
  raw?: any;
};

export default function DevInfraChatPage() {
  const [prompt, setPrompt] = useState(
    "deployment webui-frontend 2 1Gi.",
  );
  const [dryRun, setDryRun] = useState(true);
  const [loadingPlan, setLoadingPlan] = useState(false);
  const [loadingApply, setLoadingApply] = useState(false);
  const [planResult, setPlanResult] = useState<DevInfraResponse | null>(
    null,
  );
  const [applyResult, setApplyResult] =
    useState<DevInfraResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  const callPlan = async () => {
    setLoadingPlan(true);
    setError(null);
    setApplyResult(null);
    try {
      const res = await axios.post("/api/devinfra/plan", {
        description: prompt,
        dryrun: true,
      });
      setPlanResult(res.data);
    } catch (e: any) {
      console.error(e);
      setPlanResult(null);
      setError(
        e?.response?.data?.detail ??
          "DevInfra‑агент не смог построить план.",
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
        dryrun: dryRun,
      });
      setApplyResult(res.data);
    } catch (e: any) {
      console.error(e);
      setApplyResult(null);
      setError(
        e?.response?.data?.detail ??
          "DevInfra‑агент не смог применить изменения.",
      );
    } finally {
      setLoadingApply(false);
    }
  };

  return (
    <div className="page-fade">
      <h1 className="text-2xl sm:text-3xl md:text-4xl font-semibold tracking-tight text-slate-50">
        DevInfra‑чат
      </h1>
      <p className="mt-2 text-xs sm:text-sm text-slate-200/80">
        Формулируй высокоуровневые запросы, а агент сгенерирует план, diff и GitOps‑деплой в Kubernetes.
      </p>

      <div className="mt-6 grid gap-6 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1.1fr)]">
        <GlassPanel>
          <h2 className="mb-2 text-sm font-medium text-slate-100">
            Запрос к DevInfra‑агенту
          </h2>
          <textarea
            className="mt-3 h-48 w-full resize-none rounded-2xl border border-white/15
                       bg-slate-950/70 px-4 py-3 text-sm leading-relaxed text-slate-50
                       shadow-inner shadow-slate-900/70 outline-none ring-0
                       focus:border-cyan-400/70 focus:ring-2 focus:ring-cyan-400/30"
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            placeholder="Например: разверни Next.js фронтенд и FastAPI бэкенд с canary‑деплоем через Argo Rollouts…"
          />

          <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
            <label className="flex items-center gap-2 text-xs text-slate-200/80">
              <input
                type="checkbox"
                checked={dryRun}
                onChange={(e) => setDryRun(e.target.checked)}
                className="h-3.5 w-3.5 rounded border-slate-500 bg-slate-900 text-cyan-400 focus:ring-0"
              />
              <span>Dry run</span>
            </label>

            <div className="flex flex-wrap gap-2">
              <button
                className="glass-button glass-button-secondary text-xs"
                disabled={loadingPlan}
                onClick={callPlan}
              >
                {loadingPlan ? "Генерация плана..." : "Сгенерировать план"}
              </button>
              <button
                className="glass-button text-xs"
                disabled={loadingApply}
                onClick={callApply}
              >
                {loadingApply
                  ? "Применение diff..."
                  : "Применить через GitOps"}
              </button>
            </div>
          </div>

          {error && (
            <div className="mt-3 rounded-xl border border-rose-400/70 bg-rose-900/50 px-3 py-2 text-xs text-rose-50">
              {error}
            </div>
          )}

          <p className="mt-3 text-11px text-slate-300/80">
            Под капотом: вызовы <code>/api/devinfra/plan</code> и{" "}
            <code>/api/devinfra/apply</code>, которые проксируют запросы к бэкенду
            с Refact/OpenHands‑агентом и Argo CD.
          </p>
        </GlassPanel>

        <div className="space-y-6">
          <GlassPanel>
            <h2 className="mb-2 text-sm font-medium text-slate-100">
              План и действия
            </h2>
            {planResult ? (
              <pre className="max-h-60 overflow-auto whitespace-pre-wrap text-[11px] leading-relaxed text-slate-100/95">
                {planResult.plan ?? JSON.stringify(planResult, null, 2)}
              </pre>
            ) : (
              <p className="text-xs text-slate-400">
                Сначала сформируй план — агент выдаст шаги, diff и артефакты для GitOps.
              </p>
            )}
          </GlassPanel>

          <GlassPanel>
            <h2 className="mb-2 text-sm font-medium text-slate-100">
              Результат применения
            </h2>
            {applyResult ? (
              <pre className="max-h-52 overflow-auto whitespace-pre-wrap text-[11px] leading-relaxed text-slate-100/95">
                {applyResult.summary ?? JSON.stringify(applyResult, null, 2)}
              </pre>
            ) : (
              <p className="text-xs text-slate-400">
                После нажатия «Применить через GitOps» здесь появится результат dry‑run /
                реального деплоя и ссылки на Argo CD.
              </p>
            )}
          </GlassPanel>
        </div>
      </div>
    </div>
  );
}

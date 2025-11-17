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
      setError(
        e?.response?.data?.detail ??
          "Не удалось выполнить DevInfra-операцию."
      );
    } finally {
      setLoadingApply(false);
    }
  };

  return (
    <div className="glass-panel">
      <h1 style={{ fontSize: 22, marginBottom: 8 }}>DevInfra-чат</h1>
      <p
        style={{
          fontSize: 13,
          color: "rgba(226,232,240,0.8)",
          marginBottom: 16,
        }}
      >
        Опиши на естественном языке желаемое изменение инфраструктуры. DevInfra
        сформирует план (kubectl/helm/kustomize yaml) и при необходимости
        применит его к кластеру.
      </p>

      <div
        style={{
          display: "grid",
          gridTemplateColumns: "minmax(0, 1.4fr) minmax(0, 1.1fr)",
          gap: 16,
        }}
      >
        {/* Левая колонка: ввод и управление */}
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            gap: 12,
          }}
        >
          <label
            style={{
              fontSize: 13,
              color: "rgba(226,232,240,0.9)",
              marginBottom: 4,
            }}
          >
            Описание задачи для DevInfra
          </label>
          <textarea
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            rows={6}
            style={{
              resize: "vertical",
              width: "100%",
              borderRadius: 16,
              border: "1px solid rgba(148,163,184,0.5)",
              background:
                "radial-gradient(circle at top left, rgba(15,23,42,0.95), rgba(15,23,42,0.98))",
              color: "#e5e7eb",
              padding: "10px 12px",
              fontSize: 13,
              outline: "none",
              boxShadow: "0 12px 30px rgba(15,23,42,0.8)",
            }}
          />

          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 8,
              marginTop: 4,
            }}
          >
            <div
              style={{
                display: "flex",
                gap: 8,
                alignItems: "center",
                fontSize: 12,
                color: "rgba(226,232,240,0.85)",
              }}
            >
              <label style={{ display: "flex", alignItems: "center", gap: 6 }}>
                <input
                  type="checkbox"
                  checked={dryRun}
                  onChange={(e) => setDryRun(e.target.checked)}
                />
                <span>Dry run (без применения)</span>
              </label>
            </div>

            <div style={{ display: "flex", gap: 8 }}>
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
            <div
              style={{
                marginTop: 8,
                fontSize: 12,
                color: "#fecaca",
                background: "rgba(127,29,29,0.45)",
                borderRadius: 12,
                padding: "8px 10px",
                border: "1px solid rgba(248,113,113,0.7)",
              }}
            >
              {error}
            </div>
          )}
        </div>

        {/* Правая колонка: результаты */}
        <div
          style={{
            display: "flex",
            flexDirection: "column",
            gap: 12,
          }}
        >
          <div
            className="glass-panel"
            style={{
              padding: 12,
              maxHeight: 260,
              overflow: "auto",
            }}
          >
            <div
              style={{
                fontSize: 12,
                fontWeight: 500,
                marginBottom: 6,
                color: "rgba(226,232,240,0.9)",
              }}
            >
              План изменений
            </div>
            <pre
              style={{
                fontSize: 11,
                whiteSpace: "pre-wrap",
                wordBreak: "break-word",
                color: "rgba(226,232,240,0.85)",
              }}
            >
              {planResult?.plan ?? "Нажми «Показать план», чтобы увидеть результат dry-run."}
            </pre>
          </div>

          <div
            className="glass-panel"
            style={{
              padding: 12,
              maxHeight: 220,
              overflow: "auto",
            }}
          >
            <div
              style={{
                fontSize: 12,
                fontWeight: 500,
                marginBottom: 6,
                color: "rgba(226,232,240,0.9)",
              }}
            >
              Результат применения
            </div>
            <pre
              style={{
                fontSize: 11,
                whiteSpace: "pre-wrap",
                wordBreak: "break-word",
                color: "rgba(226,232,240,0.85)",
              }}
            >
              {applyResult?.plan ??
                "Пока нет результата. Запусти «Применить» (можно с dry-run)."}
            </pre>
          </div>
        </div>
      </div>
    </div>
  );
}

"use client";

/**
 * Predictive Alert Component - уведомления о прогнозируемых инцидентах
 * Современный toast с action buttons [web:265]
 */

import React, { useEffect, useState } from "react";
import { toast } from "react-hot-toast";
import {
  AlertTriangle,
  Zap,
  TrendingUp,
  Clock,
  X,
  ExternalLink,
} from "lucide-react";

interface PredictiveAlert {
  id: string;
  type: string;
  confidence: number;
  predicted_time: string;
  affected_service: string;
  suggested_action: string;
  metrics: Record<string, number>;
}

export function PredictiveAlertMonitor() {
  const [alerts, setAlerts] = useState<PredictiveAlert[]>([]);

  useEffect(() => {
    // Poll для predictive alerts каждые 30 секунд
    const fetchAlerts = async () => {
      try {
        const res = await fetch("http://localhost:8000/api/predictive/alerts");
        if (!res.ok) return;

        const data: PredictiveAlert[] = await res.json();

        // Показываем toast только для новых алертов
        data.forEach((alert) => {
          if (!alerts.find((a) => a.id === alert.id)) {
            showPredictiveToast(alert);
          }
        });

        setAlerts(data);
      } catch (err) {
        console.error("Predictive alerts fetch error:", err);
      }
    };

    fetchAlerts();
    const interval = setInterval(fetchAlerts, 30000);

    return () => clearInterval(interval);
  }, [alerts]);

  return null; // Компонент рендерит только toasts
}

function showPredictiveToast(alert: PredictiveAlert) {
  const minutesUntil = Math.floor(
    (new Date(alert.predicted_time).getTime() - Date.now()) / 1000 / 60,
  );

  toast.custom(
    (t) => (
      <div
        className={`${
          t.visible ? "animate-enter" : "animate-leave"
        } max-w-md w-full bg-gradient-to-r from-orange-500/90 to-red-500/90 backdrop-blur-xl shadow-2xl rounded-2xl p-5 border border-orange-400/50`}
      >
        <div className="flex items-start gap-4">
          {/* Icon */}
          <div className="flex-shrink-0 p-3 bg-white/20 rounded-xl">
            <AlertTriangle className="w-6 h-6 text-white" />
          </div>

          {/* Content */}
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-2 mb-2">
              <h4 className="text-white font-bold text-lg">Predictive Alert</h4>
              <span className="px-2 py-0.5 bg-white/30 rounded-full text-xs font-semibold text-white">
                {(alert.confidence * 100).toFixed(0)}% confidence
              </span>
            </div>

            <div className="space-y-2 mb-4">
              <div className="flex items-center gap-2 text-white/90">
                <Zap className="w-4 h-4" />
                <span className="text-sm font-medium">
                  {alert.type.toUpperCase()}
                </span>
              </div>

              <div className="flex items-center gap-2 text-white/90">
                <Clock className="w-4 h-4" />
                <span className="text-sm">
                  Predicted in{" "}
                  <span className="font-bold">{minutesUntil} minutes</span>
                </span>
              </div>

              <div className="flex items-center gap-2 text-white/90">
                <TrendingUp className="w-4 h-4" />
                <span className="text-sm">
                  Service: {alert.affected_service}
                </span>
              </div>
            </div>

            {/* Suggested Action */}
            <div className="mb-4 p-3 bg-black/30 rounded-lg border border-white/20">
              <div className="text-xs text-white/70 mb-1">
                Suggested Action:
              </div>
              <div className="text-sm text-white font-medium">
                {alert.suggested_action}
              </div>
            </div>

            {/* Action Buttons */}
            <div className="flex gap-2">
              <button
                onClick={async () => {
                  try {
                    const res = await fetch(
                      "http://localhost:8000/api/predictive/auto-scale",
                      {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({
                          service_name: alert.affected_service,
                          target_replicas: 4,
                        }),
                      },
                    );

                    if (res.ok) {
                      toast.success("✅ Auto-scaling triggered!");
                      toast.dismiss(t.id);
                    }
                  } catch (err) {
                    toast.error("Failed to trigger auto-scale");
                  }
                }}
                className="flex-1 px-4 py-2 bg-white text-orange-600 font-semibold rounded-lg hover:bg-white/90 transition-colors text-sm"
              >
                <Zap className="w-4 h-4 inline mr-1" />
                Auto-Fix Now
              </button>

              <button
                onClick={() => {
                  window.location.href = "/aiops/incidents";
                }}
                className="px-4 py-2 bg-white/20 text-white rounded-lg hover:bg-white/30 transition-colors text-sm"
              >
                <ExternalLink className="w-4 h-4 inline" />
              </button>
            </div>
          </div>

          {/* Close Button */}
          <button
            onClick={() => toast.dismiss(t.id)}
            className="flex-shrink-0 p-1 hover:bg-white/20 rounded-lg transition-colors"
          >
            <X className="w-5 h-5 text-white" />
          </button>
        </div>
      </div>
    ),
    {
      duration: 0, // Не закрывается автоматически
      position: "top-right",
    },
  );
}

// Inline CSS для animations (добавить в globals.css)
const styles = `
@keyframes enter {
  from {
    opacity: 0;
    transform: translateX(400px);
  }
  to {
    opacity: 1;
    transform: translateX(0);
  }
}

@keyframes leave {
  from {
    opacity: 1;
    transform: translateX(0);
  }
  to {
    opacity: 0;
    transform: translateX(400px);
  }
}

.animate-enter {
  animation: enter 0.3s ease-out;
}

.animate-leave {
  animation: leave 0.2s ease-in;
}
`;

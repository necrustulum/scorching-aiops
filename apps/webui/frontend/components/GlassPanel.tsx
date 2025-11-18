// apps/webui/frontend/components/GlassPanel.tsx
import { ReactNode } from "react";

type Props = {
  className?: string;
  children: ReactNode;
};

export function GlassPanel({ className = "", children }: Props) {
  return <div className={`glass-panel ${className}`.trim()}>{children}</div>;
}

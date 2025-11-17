import { ReactNode } from "react";

type Props = {
  className?: string;
  children: ReactNode;
};

export function GlassPanel({ className = "", children }: Props) {
  return (
    <div
      className={`
        rounded-2xl border border-white/10
        bg-white/8 bg-clip-padding
        p-6
        shadow-xl shadow-slate-900/50
        backdrop-blur-2xl
        ${className}
      `}
    >
      {children}
    </div>
  );
}

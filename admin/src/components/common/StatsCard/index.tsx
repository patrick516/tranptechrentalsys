// One number with a label. Neutral by default; pass `tone` and `icon` to add a
// small colour accent (left bar + tinted icon). Used on the dashboard and Stock.
import type { ComponentType, ReactNode } from "react";
import { cn } from "@/lib/utils";

export type StatsTone = "neutral" | "blue" | "green" | "red" | "amber" | "teal";

const TONES: Record<StatsTone, { bar: string; icon: string }> = {
  neutral: {
    bar: "",
    icon: "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300",
  },
  blue: {
    bar: "border-l-4 border-l-blue-600",
    icon: "bg-blue-50 text-blue-600 dark:bg-blue-950 dark:text-blue-300",
  },
  green: {
    bar: "border-l-4 border-l-emerald-600",
    icon:
      "bg-emerald-50 text-emerald-600 dark:bg-emerald-950 dark:text-emerald-300",
  },
  red: {
    bar: "border-l-4 border-l-red-600",
    icon: "bg-red-50 text-red-600 dark:bg-red-950 dark:text-red-300",
  },
  amber: {
    bar: "border-l-4 border-l-amber-500",
    icon: "bg-amber-50 text-amber-600 dark:bg-amber-950 dark:text-amber-300",
  },
  teal: {
    bar: "border-l-4 border-l-teal-600",
    icon: "bg-teal-50 text-teal-600 dark:bg-teal-950 dark:text-teal-300",
  },
};

interface StatsCardProps {
  label: string;
  value: string | number;
  subtext?: ReactNode;
  tone?: StatsTone;
  icon?: ComponentType<{ className?: string; "aria-hidden"?: boolean }>;
  // Kept so older pages that still pass it compile. It no longer changes the look.
  accent?: "blue" | "green";
  className?: string;
}

export default function StatsCard({
  label,
  value,
  subtext,
  tone = "neutral",
  icon: Icon,
  className,
}: StatsCardProps) {
  const t = TONES[tone];
  return (
    <div
      className={cn(
        "rounded-lg border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900",
        t.bar,
        className,
      )}
    >
      <div className="flex items-start justify-between gap-3">
        <p className="text-sm text-slate-500 dark:text-slate-400">{label}</p>
        {Icon && (
          <span
            className={cn(
              "flex h-8 w-8 shrink-0 items-center justify-center rounded-md",
              t.icon,
            )}
          >
            <Icon className="h-4 w-4" aria-hidden />
          </span>
        )}
      </div>
      <p className="mt-2 text-3xl font-semibold tabular-nums tracking-tight text-brand-navy dark:text-slate-100">
        {value}
      </p>
      {subtext && (
        <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">{subtext}</p>
      )}
    </div>
  );
}

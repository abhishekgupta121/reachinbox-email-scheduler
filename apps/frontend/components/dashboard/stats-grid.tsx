"use client";

import { AlertTriangle, CheckCircle2, Clock3, Layers } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import type { EmailStats } from "@/types/api";

const cards = [
  { key: "scheduled", label: "Scheduled", icon: Clock3 },
  { key: "sent", label: "Sent", icon: CheckCircle2 },
  { key: "failed", label: "Failed", icon: AlertTriangle },
  { key: "waiting", label: "Waiting in queue", icon: Layers },
] as const;

export function StatsGrid({ stats, loading }: { stats?: EmailStats; loading: boolean }) {
  const values = {
    scheduled: stats?.scheduled ?? 0,
    sent: stats?.sent ?? 0,
    failed: stats?.failed ?? 0,
    waiting: (stats?.queue.waiting ?? 0) + (stats?.queue.delayed ?? 0),
  };

  return (
    <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
      {cards.map((card) => {
        const Icon = card.icon;
        return (
          <article key={card.key} className="rounded-2xl border border-slate-200/80 bg-white p-5">
            <div className="flex items-center justify-between">
              <p className="text-sm text-slate-500">{card.label}</p>
              <Icon className="h-4 w-4 text-[#00A83F]" />
            </div>
            {loading ? (
              <Skeleton className="mt-4 h-8 w-16" />
            ) : (
              <p className="mt-3 text-3xl font-semibold tracking-tight text-slate-900">{values[card.key]}</p>
            )}
          </article>
        );
      })}
    </div>
  );
}

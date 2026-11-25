"use client";

import { Clock, Star, Trash2 } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { formatDate } from "@/lib/utils";
import type { EmailRow } from "@/types/api";

export function EmailTable({
  rows,
  mode,
  loading,
  error,
  page,
  pageSize,
  total,
  onPage,
  onSelect,
  onDelete,
}: {
  rows: EmailRow[];
  mode: "scheduled" | "sent";
  loading: boolean;
  error: boolean;
  page: number;
  pageSize: number;
  total: number;
  onPage: (page: number) => void;
  onSelect?: (row: EmailRow) => void;
  onDelete?: (row: EmailRow) => void;
}) {
  const [starred, setStarred] = useState<Record<string, boolean>>({});
  const pages = Math.max(1, Math.ceil(total / pageSize));

  if (loading) {
    return (
      <div className="space-y-3 bg-white py-2">
        {Array.from({ length: 6 }).map((_, index) => (
          <Skeleton key={index} className="h-12 w-full rounded-lg" />
        ))}
      </div>
    );
  }

  if (error) {
    return (
      <div className="rounded-2xl border border-rose-200 bg-rose-50 p-8 text-sm text-rose-700">
        The email list could not be loaded. Check that the API is running and try again.
      </div>
    );
  }

  if (rows.length === 0) {
    return (
      <div className="rounded-2xl border border-dashed border-slate-200 bg-white p-12 text-center">
        <p className="text-base font-medium text-slate-800">No emails yet</p>
        <p className="mt-1 text-sm text-slate-500">
          {mode === "scheduled"
            ? "Schedule a campaign to see recipients waiting here."
            : "Sent and failed messages will show up after the worker runs."}
        </p>
      </div>
    );
  }

  return (
    <div className="bg-white">
      <div className="divide-y divide-slate-100 border-t border-slate-100">
        {rows.map((row) => {
          const isStarred = Boolean(starred[row.id]);
          const snippet = row.body ? row.body.replace(/\s+/g, " ").trim() : "";

          return (
            <div
              key={row.id}
              onClick={onSelect ? () => onSelect(row) : undefined}
              className={`flex flex-wrap items-center gap-x-4 gap-y-2 px-3 py-3.5 text-sm transition sm:flex-nowrap ${
                onSelect ? "cursor-pointer hover:bg-slate-50/80" : ""
              }`}
            >
              <div className="w-48 shrink-0 truncate font-medium text-slate-900">
                To: {row.recipient}
              </div>

              <div className="shrink-0">
                {row.status === "SCHEDULED" || row.status === "PROCESSING" ? (
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-[#FDE2C4] bg-[#FFF4E8] px-2.5 py-0.5 text-xs font-medium text-[#D97706]">
                    <Clock className="h-3 w-3" />
                    {formatDate(row.scheduledAt)}
                  </span>
                ) : row.status === "FAILED" ? (
                  <span className="inline-flex items-center rounded-full bg-rose-50 px-2.5 py-0.5 text-xs font-medium text-rose-700">
                    Failed
                  </span>
                ) : (
                  <span className="inline-flex items-center rounded-full bg-[#F1F3F5] px-2.5 py-0.5 text-xs font-medium text-slate-700">
                    Sent
                  </span>
                )}
              </div>

              <div className="min-w-0 flex-1 truncate">
                <span className="font-semibold text-slate-900">{row.subject}</span>
                {snippet ? <span className="text-slate-400"> - {snippet}</span> : null}
                {mode === "scheduled" && row.campaignSubject ? (
                  <span className="ml-2 text-xs text-slate-400">· {row.campaignSubject}</span>
                ) : null}
                {mode === "sent" && row.senderEmail ? (
                  <span className="ml-2 text-xs text-slate-400">· {row.senderEmail}</span>
                ) : null}
              </div>

              <div className="ml-auto flex shrink-0 items-center gap-3">
                {row.previewUrl ? (
                  <a
                    className="text-xs font-medium text-[#00A83F] hover:underline"
                    href={row.previewUrl}
                    target="_blank"
                    rel="noreferrer"
                    onClick={(event) => event.stopPropagation()}
                  >
                    Preview
                  </a>
                ) : null}
                <button
                  type="button"
                  aria-label="Star email"
                  onClick={(event) => {
                    event.stopPropagation();
                    setStarred((prev) => ({ ...prev, [row.id]: !prev[row.id] }));
                  }}
                  className={`rounded p-1 transition ${
                    isStarred ? "text-amber-400" : "text-slate-300 hover:text-slate-400"
                  }`}
                >
                  <Star className={`h-4 w-4 ${isStarred ? "fill-current" : ""}`} />
                </button>
                {onDelete ? (
                  <button
                    type="button"
                    aria-label={`Delete email to ${row.recipient}`}
                    onClick={(event) => {
                      event.stopPropagation();
                      onDelete(row);
                    }}
                    className="rounded p-1 text-slate-300 transition hover:bg-rose-50 hover:text-rose-600"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                ) : null}
              </div>
            </div>
          );
        })}
      </div>

      <div className="flex items-center justify-between border-t border-slate-100 px-3 py-3 text-xs text-slate-500">
        <span>
          {total} result{total === 1 ? "" : "s"}
        </span>
        <div className="flex items-center gap-2">
          <Button variant="secondary" size="sm" disabled={page <= 1} onClick={() => onPage(page - 1)}>
            Previous
          </Button>
          <span>
            {page} / {pages}
          </span>
          <Button variant="secondary" size="sm" disabled={page >= pages} onClick={() => onPage(page + 1)}>
            Next
          </Button>
        </div>
      </div>
    </div>
  );
}

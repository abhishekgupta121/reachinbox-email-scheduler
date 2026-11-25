"use client";

import { ChevronDown, Clock, LayoutDashboard, LogOut, Plug, Send } from "lucide-react";
import { useState } from "react";
import type { AuthUser, EmailStats, SlackStatus } from "@/types/api";

export type TabId = "overview" | "scheduled" | "sent" | "integrations";

export function Sidebar({
  tab,
  onTab,
  onCompose,
  onLogout,
  user,
  slack,
  stats,
}: {
  tab: TabId;
  onTab: (tab: TabId) => void;
  onCompose: () => void;
  onLogout: () => void;
  user?: AuthUser;
  slack?: SlackStatus;
  stats?: EmailStats;
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const scheduledCount = (stats?.scheduled ?? 0) + (stats?.processing ?? 0);
  const sentCount = (stats?.sent ?? 0) + (stats?.failed ?? 0);

  return (
    <aside className="flex w-full shrink-0 flex-col border-b border-slate-100 bg-white px-4 py-4 lg:min-h-screen lg:w-64 lg:border-b-0 lg:border-r">
      <div className="px-1.5 pb-4">
        <span className="inline-flex items-center gap-2">
          <svg className="h-6 w-12 text-slate-900" viewBox="0 0 64 24" fill="none" aria-label="ReachInbox">
            <path d="M4 4h14v16H4V4Zm4 4v8h6V8H8Z" fill="currentColor" />
            <path d="M22 4h5v16h-5V4Zm5 0 7 10V4h5v16h-5l-7-10v10" stroke="currentColor" strokeWidth="3.2" strokeLinejoin="miter" />
            <path d="M44 4h15v5H49v2h10v9H44v-5h10v-1H44V4Z" fill="currentColor" />
          </svg>
        </span>
      </div>

      {user ? (
        <div className="relative mb-3">
          <button
            type="button"
            onClick={() => setMenuOpen((prev) => !prev)}
            className="flex w-full items-center justify-between gap-2.5 rounded-xl bg-[#F5F7F9] px-3 py-2.5 text-left transition hover:bg-slate-100"
          >
            <div className="flex min-w-0 items-center gap-2.5">
              {user.avatar ? (
                <img src={user.avatar} alt="" className="h-8 w-8 shrink-0 rounded-full object-cover" />
              ) : (
                <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-[#00A83F] text-xs font-semibold text-white">
                  {(user.name || user.email).slice(0, 1).toUpperCase()}
                </span>
              )}
              <div className="min-w-0">
                <p className="truncate text-sm font-medium text-slate-900">{user.name || "Signed in"}</p>
                <p className="truncate text-[11px] text-slate-500">{user.email}</p>
              </div>
            </div>
            <ChevronDown className="h-4 w-4 shrink-0 text-slate-400" />
          </button>

          {menuOpen ? (
            <div className="absolute left-0 right-0 top-full z-20 mt-1 rounded-xl border border-slate-200 bg-white p-1.5 shadow-lg">
              <button
                type="button"
                onClick={() => {
                  setMenuOpen(false);
                  onLogout();
                }}
                className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                <LogOut className="h-3.5 w-3.5 text-slate-400" />
                Log out
              </button>
            </div>
          ) : null}
        </div>
      ) : null}

      <button
        type="button"
        onClick={onCompose}
        className="mb-5 flex h-10 w-full items-center justify-center rounded-full border border-[#00A83F] bg-white text-sm font-medium text-[#00A83F] transition hover:bg-[#EBF9F1]"
      >
        Compose
      </button>

      <div className="space-y-5">
        <div>
          <p className="mb-1.5 px-2.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400">CORE</p>
          <nav className="flex gap-1 overflow-x-auto lg:flex-col">
            <NavItem
              active={tab === "scheduled"}
              icon={Clock}
              label="Scheduled"
              badge={scheduledCount}
              onClick={() => onTab("scheduled")}
            />
            <NavItem
              active={tab === "sent"}
              icon={Send}
              label="Sent"
              badge={sentCount}
              onClick={() => onTab("sent")}
            />
          </nav>
        </div>

        <div>
          <p className="mb-1.5 px-2.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400">WORKSPACE</p>
          <nav className="flex gap-1 overflow-x-auto lg:flex-col">
            <NavItem
              active={tab === "overview"}
              icon={LayoutDashboard}
              label="Overview"
              onClick={() => onTab("overview")}
            />
            <NavItem
              active={tab === "integrations"}
              icon={Plug}
              label="Integrations"
              dot={slack?.connected ? "connected" : "disconnected"}
              onClick={() => onTab("integrations")}
            />
          </nav>
        </div>
      </div>

      <div className="mt-auto hidden pt-6 text-xs text-slate-400 lg:block">
        <div className="flex items-center justify-between rounded-xl bg-slate-50 px-3 py-2.5">
          <span>Slack</span>
          <span className={slack?.connected ? "font-medium text-[#00A83F]" : "text-slate-400"}>
            {slack?.connected ? slack.teamName || "Connected" : "Not connected"}
          </span>
        </div>
      </div>
    </aside>
  );
}

function NavItem({
  active,
  icon: Icon,
  label,
  badge,
  dot,
  onClick,
}: {
  active: boolean;
  icon: typeof Clock;
  label: string;
  badge?: number;
  dot?: "connected" | "disconnected";
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`flex items-center justify-between gap-2 rounded-xl px-3 py-2 text-sm transition ${
        active
          ? "bg-[#EAF7EE] font-medium text-slate-900"
          : "text-slate-600 hover:bg-slate-50 hover:text-slate-900"
      }`}
    >
      <span className="flex items-center gap-2.5">
        <Icon className={`h-4 w-4 ${active ? "text-slate-800" : "text-slate-500"}`} />
        <span>{label}</span>
      </span>
      {badge !== undefined ? (
        <span className={`text-xs ${active ? "font-medium text-slate-700" : "text-slate-400"}`}>{badge}</span>
      ) : dot ? (
        <span
          className={`h-2 w-2 rounded-full ${dot === "connected" ? "bg-[#00A83F]" : "bg-slate-300"}`}
          aria-hidden="true"
        />
      ) : null}
    </button>
  );
}

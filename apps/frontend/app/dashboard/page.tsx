"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, ExternalLink, FileText, Filter, RotateCw, Search, Star, Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { ComposeDialog } from "@/components/dashboard/compose-dialog";
import { EmailTable } from "@/components/dashboard/email-table";
import { IntegrationsPanel } from "@/components/dashboard/integrations-panel";
import { Sidebar, type TabId } from "@/components/dashboard/sidebar";
import { StatsGrid } from "@/components/dashboard/stats-grid";
import { Badge } from "@/components/ui/badge";
import { useCampaigns, useEmailPage, useMe, useSenders, useSlack, useStats } from "@/hooks/use-dashboard";
import { formatDate } from "@/lib/utils";
import { api, errorMessage } from "@/services/api";
import type { EmailRow } from "@/types/api";

export default function DashboardPage() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const me = useMe();
  const [tab, setTab] = useState<TabId>("scheduled");
  const [composeOpen, setComposeOpen] = useState(false);
  const [selectedEmail, setSelectedEmail] = useState<EmailRow | null>(null);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("");
  const [campaignId, setCampaignId] = useState("");
  const [page, setPage] = useState(1);

  useEffect(() => {
    if (me.isError) router.replace("/");
  }, [me.isError, router]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const slackParam = params.get("slack");
    if (slackParam === "connected") {
      toast.success("Slack connected");
      router.replace("/dashboard");
    } else if (slackParam === "error") {
      toast.error("Slack connection failed");
      router.replace("/dashboard");
    }
  }, [router]);

  const view = tab === "sent" ? "sent" : "scheduled";
  const list = useEmailPage({
    view,
    page,
    status,
    campaignId,
    q: query.trim(),
  });
  const stats = useStats();
  const campaigns = useCampaigns();
  const senders = useSenders();
  const slack = useSlack();

  const deleteEmail = useMutation({
    mutationFn: (id: string) => api.deleteEmail(id),
    onSuccess: async (_data, deletedId) => {
      toast.success("Email deleted");
      if (selectedEmail?.id === deletedId) setSelectedEmail(null);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["emails"] }),
        queryClient.invalidateQueries({ queryKey: ["stats"] }),
        queryClient.invalidateQueries({ queryKey: ["campaigns"] }),
      ]);
    },
    onError: (error) => toast.error(errorMessage(error)),
  });

  async function handleRefresh() {
    setRefreshing(true);
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["emails"] }),
      queryClient.invalidateQueries({ queryKey: ["stats"] }),
      queryClient.invalidateQueries({ queryKey: ["campaigns"] }),
    ]);
    setRefreshing(false);
  }

  async function handleLogout() {
    await api.logout();
    queryClient.clear();
    router.replace("/");
  }

  if (me.isLoading || !me.data) {
    return <div className="grid min-h-screen place-items-center text-sm text-slate-500">Loading your workspace...</div>;
  }

  return (
    <div className="min-h-screen bg-white lg:flex">
      <Sidebar
        tab={tab}
        onTab={(next) => {
          setTab(next);
          setSelectedEmail(null);
          setPage(1);
          setStatus("");
        }}
        onCompose={() => setComposeOpen(true)}
        onLogout={() => void handleLogout()}
        user={me.data}
        slack={slack.data}
        stats={stats.data}
      />

      <div className="min-w-0 flex-1">
        {selectedEmail ? (
          <EmailDetailView
            email={selectedEmail}
            onBack={() => setSelectedEmail(null)}
            onDelete={() => deleteEmail.mutate(selectedEmail.id)}
          />
        ) : (
          <>
            {tab === "scheduled" || tab === "sent" ? (
              <header className="flex items-center gap-3 px-6 py-4">
                <div className="relative flex-1 max-w-2xl">
                  <Search className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                  <input
                    className="h-10 w-full rounded-full bg-[#F4F5F7] pl-10 pr-4 text-sm text-slate-900 outline-none transition placeholder:text-slate-400 focus:ring-2 focus:ring-[#00A83F]/25"
                    placeholder="Search"
                    value={query}
                    onChange={(event) => {
                      setQuery(event.target.value);
                      setPage(1);
                    }}
                  />
                </div>
                <button
                  type="button"
                  aria-label="Toggle filters"
                  onClick={() => setFiltersOpen((prev) => !prev)}
                  className={`rounded-full p-2 transition ${
                    filtersOpen || status || campaignId
                      ? "bg-[#EAF7EE] text-[#00A83F]"
                      : "text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                  }`}
                >
                  <Filter className="h-4 w-4" />
                </button>
                <button
                  type="button"
                  aria-label="Refresh emails"
                  onClick={() => void handleRefresh()}
                  className="rounded-full p-2 text-slate-400 transition hover:bg-slate-100 hover:text-slate-700"
                >
                  <RotateCw className={`h-4 w-4 ${refreshing ? "animate-spin" : ""}`} />
                </button>
              </header>
            ) : (
              <header className="border-b border-slate-100 px-6 py-4">
                <h1 className="text-lg font-semibold text-slate-900">
                  {tab === "overview" ? "Overview" : "Integrations"}
                </h1>
              </header>
            )}

            <main className="px-6 pb-8">
              {(tab === "scheduled" || tab === "sent") && filtersOpen ? (
                <div className="mb-3 flex flex-wrap items-center gap-3 rounded-xl bg-[#F8FAFC] p-3">
                  <select
                    className="h-9 rounded-lg border border-slate-200 bg-white px-3 text-xs text-slate-700"
                    value={campaignId}
                    onChange={(event) => {
                      setCampaignId(event.target.value);
                      setPage(1);
                    }}
                  >
                    <option value="">All campaigns</option>
                    {(campaigns.data?.data ?? []).map((campaign) => (
                      <option key={campaign.id} value={campaign.id}>
                        {campaign.subject}
                      </option>
                    ))}
                  </select>
                  <select
                    className="h-9 rounded-lg border border-slate-200 bg-white px-3 text-xs text-slate-700"
                    value={status}
                    onChange={(event) => {
                      setStatus(event.target.value);
                      setPage(1);
                    }}
                  >
                    <option value="">All statuses</option>
                    {tab === "scheduled" ? (
                      <>
                        <option value="SCHEDULED">Scheduled</option>
                        <option value="PROCESSING">Processing</option>
                      </>
                    ) : (
                      <>
                        <option value="SENT">Sent</option>
                        <option value="FAILED">Failed</option>
                      </>
                    )}
                  </select>
                  {campaignId || status ? (
                    <button
                      type="button"
                      onClick={() => {
                        setCampaignId("");
                        setStatus("");
                        setPage(1);
                      }}
                      className="text-xs font-medium text-[#00A83F] hover:underline"
                    >
                      Clear filters
                    </button>
                  ) : null}
                </div>
              ) : null}

              {tab === "scheduled" || tab === "sent" ? (
                <EmailTable
                  mode={view}
                  rows={list.data?.data ?? []}
                  loading={list.isLoading}
                  error={list.isError}
                  page={page}
                  pageSize={list.data?.pageSize ?? 20}
                  total={list.data?.total ?? 0}
                  onPage={setPage}
                  onSelect={setSelectedEmail}
                  onDelete={(row) => deleteEmail.mutate(row.id)}
                />
              ) : null}

              {tab === "overview" ? (
                <div className="space-y-5 pt-5">
                  <StatsGrid stats={stats.data} loading={stats.isLoading} />
                  <section className="rounded-2xl border border-slate-200/80 bg-white p-5 text-sm text-slate-600">
                    <p>
                      Queue right now: {stats.data?.queue.active ?? 0} active, {stats.data?.queue.delayed ?? 0} delayed,{" "}
                      {stats.data?.processing ?? 0} processing in PostgreSQL.
                    </p>
                    <p className="mt-1 text-xs text-slate-400">
                      The dashboard refreshes every 5 seconds while this tab is visible.
                    </p>
                  </section>
                  <section className="overflow-hidden rounded-2xl border border-slate-200/80 bg-white">
                    <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
                      <h2 className="text-sm font-semibold text-slate-900">Recent campaigns</h2>
                      <span className="text-xs text-slate-500">{campaigns.data?.total ?? 0} total</span>
                    </div>
                    {campaigns.data && campaigns.data.data.length > 0 ? (
                      <div className="overflow-x-auto">
                        <table className="min-w-full text-left text-sm">
                          <thead className="bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
                            <tr>
                              <th className="px-4 py-3 font-medium">Subject</th>
                              <th className="px-4 py-3 font-medium">Emails</th>
                              <th className="px-4 py-3 font-medium">Start</th>
                              <th className="px-4 py-3 font-medium">Status</th>
                            </tr>
                          </thead>
                          <tbody>
                            {campaigns.data.data.slice(0, 8).map((campaign) => (
                              <tr
                                key={campaign.id}
                                className="cursor-pointer border-t border-slate-100 transition hover:bg-slate-50"
                                onClick={() => {
                                  setCampaignId(campaign.id);
                                  setFiltersOpen(true);
                                  setPage(1);
                                  setStatus("");
                                  setTab("scheduled");
                                }}
                              >
                                <td className="px-4 py-3 font-medium text-slate-800">{campaign.subject}</td>
                                <td className="px-4 py-3 text-slate-600">{campaign.totalEmails}</td>
                                <td className="px-4 py-3 text-slate-600">{formatDate(campaign.startTime)}</td>
                                <td className="px-4 py-3">
                                  <Badge value={campaign.status} />
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    ) : (
                      <p className="px-5 py-8 text-sm text-slate-500">
                        No campaigns scheduled yet. Click Compose to schedule your first batch.
                      </p>
                    )}
                  </section>
                </div>
              ) : null}

              {tab === "integrations" ? (
                <div className="pt-5">
                  <IntegrationsPanel slack={slack.data} senders={senders.data ?? []} />
                </div>
              ) : null}
            </main>
          </>
        )}
      </div>

      <ComposeDialog open={composeOpen} onOpenChange={setComposeOpen} senders={senders.data ?? []} />
    </div>
  );
}

function EmailDetailView({
  email,
  onBack,
  onDelete,
}: {
  email: EmailRow;
  onBack: () => void;
  onDelete: () => void;
}) {
  const senderLabel = email.senderName || email.senderEmail || "ReachInbox Sender";
  const initial = senderLabel.slice(0, 1).toUpperCase();

  return (
    <div className="min-h-screen bg-white">
      <header className="flex items-center justify-between border-b border-slate-100 px-6 py-4">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={onBack}
            className="rounded-lg p-1.5 text-slate-600 transition hover:bg-slate-100"
            aria-label="Back to emails"
          >
            <ArrowLeft className="h-5 w-5" />
          </button>
          <h1 className="text-lg font-semibold text-slate-900">{email.subject}</h1>
          <Badge value={email.status} />
        </div>
        <div className="flex items-center gap-3 text-slate-400">
          {email.previewUrl ? (
            <a
              href={email.previewUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 rounded-full border border-[#00A83F] px-3 py-1 text-xs font-medium text-[#00A83F] hover:bg-[#EBF9F1]"
            >
              Open Ethereal preview
              <ExternalLink className="h-3 w-3" />
            </a>
          ) : null}
          <Star className="h-4 w-4" />
          <button
            type="button"
            onClick={onDelete}
            className="rounded-lg p-1.5 text-slate-400 transition hover:bg-rose-50 hover:text-rose-600"
            aria-label="Delete email"
          >
            <Trash2 className="h-4 w-4" />
          </button>
        </div>
      </header>

      <div className="mx-auto max-w-4xl px-8 py-8">
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-center gap-3">
            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-[#00A83F] text-sm font-semibold text-white">
              {initial}
            </span>
            <div>
              <p className="text-sm font-semibold text-slate-900">
                {senderLabel}{" "}
                {email.senderEmail ? (
                  <span className="font-normal text-slate-400">&lt;{email.senderEmail}&gt;</span>
                ) : null}
              </p>
              <p className="text-xs text-slate-500">to {email.recipient}</p>
            </div>
          </div>
          <p className="text-xs text-slate-400">
            {formatDate(email.sentAt || email.scheduledAt)}
          </p>
        </div>

        {email.errorMessage ? (
          <div className="mt-6 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-700">
            {email.errorMessage}
          </div>
        ) : null}

        <div className="mt-8 whitespace-pre-wrap text-sm leading-7 text-slate-800">
          {email.body || "No message body stored."}
        </div>

        {email.attachments && email.attachments.length > 0 ? (
          <div className="mt-8 border-t border-slate-100 pt-5">
            <p className="mb-3 text-xs font-semibold uppercase tracking-wider text-slate-400">
              Attachments ({email.attachments.length})
            </p>
            <div className="flex flex-wrap gap-2">
              {email.attachments.map((file, idx) => (
                <div
                  key={`${file.filename}-${idx}`}
                  className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700"
                >
                  <FileText className="h-4 w-4 text-[#00A83F]" />
                  <span className="font-medium">{file.filename}</span>
                  <span className="text-slate-400">
                    {file.size < 1024 ? `${file.size} B` : `${Math.round(file.size / 1024)} KB`}
                  </span>
                </div>
              ))}
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}

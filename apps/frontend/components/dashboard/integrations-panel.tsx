"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { FormEvent, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { api, errorMessage } from "@/services/api";
import type { Sender, SlackStatus } from "@/types/api";

export function IntegrationsPanel({ slack, senders }: { slack?: SlackStatus; senders: Sender[] }) {
  const queryClient = useQueryClient();
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState("");
  const [editHourlyLimit, setEditHourlyLimit] = useState("");
  const [editMinimumDelay, setEditMinimumDelay] = useState("");
  const [editSmtpHost, setEditSmtpHost] = useState("");
  const [editSmtpPort, setEditSmtpPort] = useState("");
  const [editSmtpUser, setEditSmtpUser] = useState("");
  const [editSmtpPass, setEditSmtpPass] = useState("");

  const disconnect = useMutation({
    mutationFn: api.disconnectSlack,
    onSuccess: async () => {
      toast.success("Slack disconnected");
      await queryClient.invalidateQueries({ queryKey: ["slack"] });
    },
    onError: (error) => toast.error(errorMessage(error)),
  });

  const createSender = useMutation({
    mutationFn: () => api.createSender({ email, name: name || email }),
    onSuccess: async () => {
      toast.success("Sender added");
      setEmail("");
      setName("");
      await queryClient.invalidateQueries({ queryKey: ["senders"] });
    },
    onError: (error) => toast.error(errorMessage(error)),
  });

  const updateSender = useMutation({
    mutationFn: (input: {
      id: string;
      name: string;
      hourlyLimit: number;
      minimumDelay: number;
      smtpHost?: string;
      smtpPort?: number;
      smtpUser?: string;
      smtpPass?: string;
    }) =>
      api.updateSender(input.id, {
        name: input.name,
        hourlyLimit: input.hourlyLimit,
        minimumDelay: input.minimumDelay,
        smtpHost: input.smtpHost,
        smtpPort: input.smtpPort,
        smtpUser: input.smtpUser,
        smtpPass: input.smtpPass,
      }),
    onSuccess: async () => {
      toast.success("Sender updated");
      setEditingId(null);
      await queryClient.invalidateQueries({ queryKey: ["senders"] });
    },
    onError: (error) => toast.error(errorMessage(error)),
  });

  const deleteSender = useMutation({
    mutationFn: (id: string) => api.deleteSender(id),
    onSuccess: async (_data, deletedId) => {
      toast.success("Sender deleted");
      if (editingId === deletedId) setEditingId(null);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["senders"] }),
        queryClient.invalidateQueries({ queryKey: ["emails"] }),
        queryClient.invalidateQueries({ queryKey: ["stats"] }),
      ]);
    },
    onError: (error) => toast.error(errorMessage(error)),
  });

  function onCreate(event: FormEvent) {
    event.preventDefault();
    createSender.mutate();
  }

  function startEdit(sender: Sender) {
    setEditingId(sender.id);
    setEditName(sender.name);
    setEditHourlyLimit(String(sender.hourlyLimit));
    setEditMinimumDelay(String(sender.minimumDelay));
    setEditSmtpHost(sender.smtpHost ?? "");
    setEditSmtpPort(sender.smtpPort ? String(sender.smtpPort) : "");
    setEditSmtpUser(sender.smtpUser ?? "");
    setEditSmtpPass("");
  }

  return (
    <div className="grid gap-4 xl:grid-cols-2">
      <section className="rounded-2xl border border-slate-200/80 bg-white p-5">
        <h2 className="text-base font-semibold text-slate-900">Slack</h2>
        <p className="mt-1 text-sm text-slate-500">
          Posts sender name, email, hourly limit, and delay once per sender when an hourly cap is reached.
        </p>
        <div className="mt-5 rounded-xl bg-[#F5F7F9] p-4 text-sm">
          <p className="text-slate-500">Status</p>
          <p className="mt-1 font-medium text-slate-900">{slack?.connected ? "Connected" : "Disconnected"}</p>
          {slack?.connected ? (
            <p className="mt-2 text-slate-600">
              {slack.teamName || "Workspace"} {slack.channel ? `· ${slack.channel}` : ""}
            </p>
          ) : null}
        </div>
        <div className="mt-4 flex gap-2">
          <a
            href={`${api.baseURL}/api/integrations/slack/connect`}
            className="inline-flex h-10 items-center justify-center rounded-full bg-[#00A83F] px-5 text-sm font-medium text-white transition hover:bg-[#009437]"
          >
            {slack?.connected ? "Reconnect Slack" : "Connect Slack"}
          </a>
          {slack?.connected ? (
            <Button variant="danger" onClick={() => disconnect.mutate()} disabled={disconnect.isPending}>
              Disconnect
            </Button>
          ) : null}
        </div>
      </section>

      <section className="rounded-2xl border border-slate-200/80 bg-white p-5">
        <h2 className="text-base font-semibold text-slate-900">Senders</h2>
        <p className="mt-1 text-xs text-slate-500">
          Set each sender&apos;s hourly mail limit, delay between emails, and optional custom SMTP.
        </p>
        <ul className="mt-4 divide-y divide-slate-100">
          {senders.map((sender) => (
            <li key={sender.id} className="py-3 text-sm">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <p className="font-medium text-slate-800">{sender.name}</p>
                  <p className="text-slate-500">
                    {sender.email}
                    {sender.smtpHost ? (
                      <span className="ml-2 text-xs text-[#00A83F]">· Custom SMTP ({sender.smtpHost})</span>
                    ) : null}
                  </p>
                </div>
                <div className="flex items-center gap-3">
                  <p className="text-xs text-slate-500">
                    {sender.hourlyLimit}/hour · {sender.minimumDelay}ms
                  </p>
                  {editingId === sender.id ? null : (
                    <>
                      <Button type="button" variant="ghost" size="sm" onClick={() => startEdit(sender)}>
                        Edit
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="text-rose-600 hover:bg-rose-50 hover:text-rose-700"
                        disabled={deleteSender.isPending}
                        onClick={() => deleteSender.mutate(sender.id)}
                      >
                        Delete
                      </Button>
                    </>
                  )}
                </div>
              </div>
              {editingId === sender.id ? (
                <form
                  className="mt-3 space-y-3 rounded-xl bg-slate-50 p-3.5"
                  onSubmit={(event) => {
                    event.preventDefault();
                    updateSender.mutate({
                      id: sender.id,
                      name: editName.trim() || sender.name,
                      hourlyLimit: Math.max(1, Number(editHourlyLimit) || sender.hourlyLimit),
                      minimumDelay: Math.max(0, Number(editMinimumDelay) || 0),
                      smtpHost: editSmtpHost.trim(),
                      smtpPort: editSmtpPort.trim() ? Number(editSmtpPort) : undefined,
                      smtpUser: editSmtpUser.trim(),
                      ...(editSmtpPass ? { smtpPass: editSmtpPass } : {}),
                    });
                  }}
                >
                  <div className="grid gap-3 sm:grid-cols-3">
                    <label className="block space-y-1">
                      <span className="text-[11px] font-medium text-slate-600">Sender name</span>
                      <Input
                        type="text"
                        placeholder="Sender name"
                        value={editName}
                        onChange={(event) => setEditName(event.target.value)}
                      />
                    </label>
                    <label className="block space-y-1">
                      <span className="text-[11px] font-medium text-slate-600">Emails / hour limit</span>
                      <Input
                        type="number"
                        min={1}
                        placeholder="200"
                        value={editHourlyLimit}
                        onChange={(event) => setEditHourlyLimit(event.target.value)}
                      />
                    </label>
                    <label className="block space-y-1">
                      <span className="text-[11px] font-medium text-slate-600">Delay between emails (ms)</span>
                      <Input
                        type="number"
                        min={0}
                        placeholder="2000"
                        value={editMinimumDelay}
                        onChange={(event) => setEditMinimumDelay(event.target.value)}
                      />
                    </label>
                  </div>
                  <div className="grid gap-2 pt-1 sm:grid-cols-4">
                    <Input
                      type="text"
                      placeholder="SMTP host (optional)"
                      value={editSmtpHost}
                      onChange={(event) => setEditSmtpHost(event.target.value)}
                    />
                    <Input
                      type="number"
                      min={1}
                      max={65535}
                      placeholder="Port (587)"
                      value={editSmtpPort}
                      onChange={(event) => setEditSmtpPort(event.target.value)}
                    />
                    <Input
                      type="text"
                      placeholder="SMTP user"
                      value={editSmtpUser}
                      onChange={(event) => setEditSmtpUser(event.target.value)}
                    />
                    <Input
                      type="password"
                      placeholder={sender.hasSmtpPassword ? "New SMTP pass" : "SMTP password"}
                      value={editSmtpPass}
                      onChange={(event) => setEditSmtpPass(event.target.value)}
                    />
                  </div>
                  <div className="flex justify-end gap-2">
                    <Button type="button" variant="secondary" size="sm" onClick={() => setEditingId(null)}>
                      Cancel
                    </Button>
                    <Button
                      type="submit"
                      size="sm"
                      className="bg-[#00A83F] hover:bg-[#009437]"
                      disabled={updateSender.isPending}
                    >
                      Save
                    </Button>
                  </div>
                </form>
              ) : null}
            </li>
          ))}
          {senders.length === 0 ? <li className="py-6 text-sm text-slate-500">No senders yet.</li> : null}
        </ul>
        <form onSubmit={onCreate} className="mt-4 grid gap-2 sm:grid-cols-[1fr_1fr_auto]">
          <Input
            required
            type="email"
            placeholder="sender@example.com"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
          />
          <Input placeholder="Display name" value={name} onChange={(event) => setName(event.target.value)} />
          <Button type="submit" variant="secondary" disabled={createSender.isPending}>
            Add
          </Button>
        </form>
      </section>
    </div>
  );
}

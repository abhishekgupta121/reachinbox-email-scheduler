"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeft,
  Bold,
  Calendar,
  Clock,
  FileText,
  Italic,
  List,
  Paperclip,
  Quote,
  Redo2,
  Underline,
  Undo2,
  Upload,
  X,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import { extractTextFromRecipientFile, parseRecipientText } from "@/lib/csv";
import { composeSchema, type ComposeValues } from "@/lib/validators";
import { api, errorMessage } from "@/services/api";
import type { EmailAttachment, Sender } from "@/types/api";

const MAX_ATTACHMENTS = 5;
const MAX_TOTAL_BYTES = 5 * 1024 * 1024;

export function ComposeDialog({
  open,
  onOpenChange,
  senders,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  senders: Sender[];
}) {
  const queryClient = useQueryClient();
  const recipientFileRef = useRef<HTMLInputElement | null>(null);
  const attachmentInputRef = useRef<HTMLInputElement | null>(null);
  const bodyRef = useRef<HTMLTextAreaElement | null>(null);

  const [recipientText, setRecipientText] = useState("");
  const [draftRecipient, setDraftRecipient] = useState("");
  const [showAllRecipients, setShowAllRecipients] = useState(false);
  const [listFileName, setListFileName] = useState<string | null>(null);
  const [attachments, setAttachments] = useState<EmailAttachment[]>([]);
  const [customSenderOpen, setCustomSenderOpen] = useState(false);
  const [customSenderName, setCustomSenderName] = useState("");
  const [customSenderEmail, setCustomSenderEmail] = useState("");
  const [scheduleMenuOpen, setScheduleMenuOpen] = useState(false);
  const [scheduleEdited, setScheduleEdited] = useState(false);
  const [idempotencyKey, setIdempotencyKey] = useState(() => crypto.randomUUID());
  const [bodyHistory, setBodyHistory] = useState<string[]>([""]);
  const [historyIndex, setHistoryIndex] = useState(0);

  const form = useForm<ComposeValues>({
    resolver: zodResolver(composeSchema),
    defaultValues: {
      subject: "",
      body: "",
      senderId: senders[0]?.id ?? "",
      startTime: toLocalInput(new Date(Date.now() + 5 * 60 * 1000)),
      delayBetweenEmails: 2000,
      hourlyLimit: 200,
    },
  });

  useEffect(() => {
    if (!open) return;
    setIdempotencyKey(crypto.randomUUID());
    setScheduleEdited(false);
    setScheduleMenuOpen(false);
    setCustomSenderOpen(false);
    form.setValue("startTime", toLocalInput(new Date(Date.now() + 5 * 60 * 1000)));
    if (senders.length === 0) {
      void queryClient.invalidateQueries({ queryKey: ["senders"] });
    }
  }, [open, form, senders.length, queryClient]);

  const selectedSenderId = form.watch("senderId");

  useEffect(() => {
    if (!open) return;
    const current = form.getValues("senderId");
    const matched = senders.find((sender) => sender.id === current) ?? senders[0];
    if (!matched) {
      form.setValue("senderId", "");
      return;
    }
    if (matched.id !== current) {
      form.setValue("senderId", matched.id);
    }
    form.setValue("hourlyLimit", matched.hourlyLimit);
    form.setValue("delayBetweenEmails", matched.minimumDelay);
  }, [open, senders, selectedSenderId, form]);

  const parsed = useMemo(() => parseRecipientText(recipientText), [recipientText]);
  const allRecipients = useMemo(
    () => parseRecipientText(draftRecipient.trim() ? `${recipientText}\n${draftRecipient}` : recipientText),
    [recipientText, draftRecipient],
  );

  const visibleRecipients = showAllRecipients ? parsed.valid : parsed.valid.slice(0, 3);
  const overflowCount = Math.max(0, parsed.valid.length - visibleRecipients.length);

  const schedule = useMutation({
    mutationFn: (values: ComposeValues) =>
      api.schedule({
        subject: values.subject,
        body: values.body,
        recipients: allRecipients.valid,
        senderId: values.senderId,
        startTime: new Date(values.startTime).toISOString(),
        delayBetweenEmails: Number(values.delayBetweenEmails),
        hourlyLimit: Number(values.hourlyLimit),
        idempotencyKey,
        attachments: attachments.length > 0 ? attachments : undefined,
      }),
    onSuccess: async (result) => {
      toast.success(`Scheduled ${result.scheduled} email${result.scheduled === 1 ? "" : "s"}`);
      setRecipientText("");
      setDraftRecipient("");
      setListFileName(null);
      setAttachments([]);
      setShowAllRecipients(false);
      setBodyHistory([""]);
      setHistoryIndex(0);
      form.reset({
        subject: "",
        body: "",
        senderId: senders[0]?.id ?? "",
        startTime: toLocalInput(new Date(Date.now() + 5 * 60 * 1000)),
        delayBetweenEmails: 2000,
        hourlyLimit: 200,
      });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["stats"] }),
        queryClient.invalidateQueries({ queryKey: ["emails"] }),
        queryClient.invalidateQueries({ queryKey: ["campaigns"] }),
      ]);
      onOpenChange(false);
    },
    onError: (error) => toast.error(errorMessage(error)),
  });

  const saveCustomSender = useMutation({
    mutationFn: async () => {
      const email = customSenderEmail.trim().toLowerCase();
      const name = customSenderName.trim() || email;
      const existing = senders.find((sender) => sender.email.toLowerCase() === email);
      if (existing) {
        return api.updateSender(existing.id, { name });
      }
      return api.createSender({ email, name });
    },
    onSuccess: async (sender) => {
      toast.success(`Sender ready: ${sender.name}`);
      await queryClient.invalidateQueries({ queryKey: ["senders"] });
      form.setValue("senderId", sender.id);
      setCustomSenderOpen(false);
      setCustomSenderName("");
      setCustomSenderEmail("");
    },
    onError: (error) => toast.error(errorMessage(error)),
  });

  if (!open) return null;

  async function onRecipientFile(file: File | null) {
    if (!file) return;
    try {
      const text = await extractTextFromRecipientFile(file);
      setListFileName(file.name);
      setRecipientText((prev) => (prev.trim() ? `${prev}\n${text}` : text));
    } catch {
      toast.error("Could not read recipients from that file");
    }
  }

  async function onAttachmentFiles(fileList: FileList | null) {
    if (!fileList || fileList.length === 0) return;
    const incoming = Array.from(fileList);
    if (attachments.length + incoming.length > MAX_ATTACHMENTS) {
      toast.error(`You can attach up to ${MAX_ATTACHMENTS} files per campaign.`);
      return;
    }
    const existingBytes = attachments.reduce((sum, item) => sum + item.size, 0);
    const incomingBytes = incoming.reduce((sum, item) => sum + item.size, 0);
    if (existingBytes + incomingBytes > MAX_TOTAL_BYTES) {
      toast.error("Total attachment size must be 5 MB or less.");
      return;
    }
    const encoded = await Promise.all(incoming.map(fileToAttachment));
    setAttachments((prev) => [...prev, ...encoded]);
  }

  function commitText(raw: string) {
    if (!raw.trim()) return;
    setRecipientText((prev) => (prev.trim() ? `${prev}\n${raw}` : raw));
    setDraftRecipient("");
  }

  function commitDraft() {
    commitText(draftRecipient);
  }

  function handleDraftChange(value: string) {
    if (/[\s,;\n]/.test(value)) {
      commitText(value);
      return;
    }
    setDraftRecipient(value);
  }

  function removeRecipient(target: string) {
    const remaining = parsed.valid.filter((email) => email !== target);
    setRecipientText(remaining.join("\n"));
    setDraftRecipient("");
  }

  function updateBodyText(next: string) {
    form.setValue("body", next, { shouldValidate: true });
    const sliced = bodyHistory.slice(0, historyIndex + 1);
    setBodyHistory([...sliced, next]);
    setHistoryIndex(sliced.length);
  }

  function wrapSelection(prefix: string, suffix = prefix) {
    const el = bodyRef.current;
    const current = form.getValues("body") ?? "";
    if (!el) {
      updateBodyText(`${current}${prefix}${suffix}`);
      return;
    }
    const start = el.selectionStart ?? current.length;
    const end = el.selectionEnd ?? current.length;
    const selected = current.slice(start, end) || "text";
    const next = `${current.slice(0, start)}${prefix}${selected}${suffix}${current.slice(end)}`;
    updateBodyText(next);
  }

  function applyPreset(hoursFromMidnight: number) {
    const date = new Date();
    date.setDate(date.getDate() + 1);
    date.setHours(hoursFromMidnight, 0, 0, 0);
    form.setValue("startTime", toLocalInput(date));
    setScheduleEdited(true);
  }

  const bodyField = form.register("body");

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-white" role="dialog" aria-modal="true" aria-label="Compose New Email">
      <form
        onSubmit={form.handleSubmit((values) => {
          if (draftRecipient.trim()) {
            commitDraft();
          }
          if (allRecipients.valid.length === 0) {
            toast.error("Add at least one valid recipient");
            return;
          }
          schedule.mutate(values);
        })}
        className="flex min-h-screen flex-col"
      >
        <input
          ref={attachmentInputRef}
          type="file"
          multiple
          className="hidden"
          onChange={(event) => {
            void onAttachmentFiles(event.target.files);
            event.target.value = "";
          }}
        />

        <header className="relative flex items-center justify-between border-b border-slate-100 px-6 py-4">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => onOpenChange(false)}
              className="rounded-lg p-1.5 text-slate-600 transition hover:bg-slate-100"
              aria-label="Back to dashboard"
            >
              <ArrowLeft className="h-5 w-5" />
            </button>
            <h1 className="text-lg font-semibold text-slate-900">Compose New Email</h1>
          </div>

          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => attachmentInputRef.current?.click()}
              className="relative rounded-lg p-2 text-slate-500 transition hover:bg-slate-100"
              aria-label="Attach files"
              title="Attach PDF, XLSX, DOCX, images, or other files"
            >
              <Paperclip className="h-5 w-5" />
              {attachments.length > 0 ? (
                <span className="absolute -right-0.5 -top-0.5 grid h-4 min-w-4 place-items-center rounded-full bg-[#00A83F] px-1 text-[10px] font-semibold text-white">
                  {attachments.length}
                </span>
              ) : null}
            </button>

            <button
              type="button"
              onClick={() => setScheduleMenuOpen((prev) => !prev)}
              className={`rounded-lg p-2 transition ${
                scheduleMenuOpen || scheduleEdited
                  ? "bg-[#EBF9F1] text-[#00A83F]"
                  : "text-slate-500 hover:bg-slate-100"
              }`}
              aria-label="Schedule send time"
            >
              <Clock className="h-5 w-5" />
            </button>

            <button
              type="submit"
              disabled={schedule.isPending}
              className="flex h-9 items-center justify-center rounded-full border border-[#00A83F] bg-white px-5 text-sm font-medium text-[#00A83F] transition hover:bg-[#EBF9F1] disabled:opacity-50"
            >
              {schedule.isPending ? "Scheduling..." : scheduleEdited ? "Send Later" : "Send"}
            </button>
          </div>

          {scheduleMenuOpen ? (
            <div className="absolute right-6 top-16 z-30 w-72 rounded-2xl border border-slate-200 bg-white p-5 shadow-xl">
              <p className="text-sm font-semibold text-slate-900">Send Later</p>
              <div className="mt-3">
                <div className="flex items-center gap-2 border-b border-slate-200 pb-2">
                  <Calendar className="h-4 w-4 text-slate-400" />
                  <input
                    type="datetime-local"
                    className="w-full text-xs text-slate-700 outline-none"
                    {...form.register("startTime", {
                      onChange: () => setScheduleEdited(true),
                    })}
                  />
                </div>
              </div>
              <div className="mt-3 space-y-1 text-left text-xs text-slate-600">
                <button
                  type="button"
                  onClick={() => applyPreset(9)}
                  className="block w-full rounded-lg px-2 py-1.5 text-left hover:bg-slate-50"
                >
                  Tomorrow
                </button>
                <button
                  type="button"
                  onClick={() => applyPreset(10)}
                  className="block w-full rounded-lg px-2 py-1.5 text-left hover:bg-slate-50"
                >
                  Tomorrow, 10:00 AM
                </button>
                <button
                  type="button"
                  onClick={() => applyPreset(11)}
                  className="block w-full rounded-lg px-2 py-1.5 text-left hover:bg-slate-50"
                >
                  Tomorrow, 11:00 AM
                </button>
                <button
                  type="button"
                  onClick={() => applyPreset(15)}
                  className="block w-full rounded-lg px-2 py-1.5 text-left hover:bg-slate-50"
                >
                  Tomorrow, 3:00 PM
                </button>
              </div>
              <div className="mt-4 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setScheduleMenuOpen(false)}
                  className="px-3 py-1.5 text-xs font-medium text-slate-600 hover:text-slate-900"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setScheduleEdited(true);
                    setScheduleMenuOpen(false);
                  }}
                  className="rounded-full border border-[#00A83F] px-4 py-1 text-xs font-medium text-[#00A83F] hover:bg-[#EBF9F1]"
                >
                  Done
                </button>
              </div>
            </div>
          ) : null}
        </header>

        <div className="mx-auto w-full max-w-4xl flex-1 space-y-5 px-6 py-7">
          <div className="space-y-2">
            <div className="flex items-center gap-4">
              <span className="w-20 shrink-0 text-sm text-slate-500">From</span>
              <div className="flex flex-1 flex-wrap items-center gap-3">
                <select
                  className="h-9 rounded-lg bg-[#F4F5F7] px-3 text-sm font-medium text-slate-800 outline-none focus:ring-2 focus:ring-[#00A83F]/30"
                  {...form.register("senderId")}
                >
                  {senders.length === 0 ? <option value="">Loading default sender...</option> : null}
                  {senders.map((sender) => (
                    <option key={sender.id} value={sender.id}>
                      {sender.name && sender.name !== sender.email
                        ? `${sender.name} <${sender.email}>`
                        : sender.email}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => {
                    const active = senders.find((s) => s.id === form.getValues("senderId"));
                    if (!customSenderOpen && active) {
                      setCustomSenderName(active.name);
                      setCustomSenderEmail(active.email);
                    }
                    setCustomSenderOpen((prev) => !prev);
                  }}
                  className="text-xs font-medium text-[#00A83F] hover:underline"
                >
                  {customSenderOpen ? "Close" : "Customize sender"}
                </button>
                {form.formState.errors.senderId?.message ? (
                  <span className="text-xs text-rose-600">{form.formState.errors.senderId.message}</span>
                ) : null}
              </div>
            </div>

            {customSenderOpen ? (
              <div className="flex flex-wrap items-center gap-2 pl-24">
                <input
                  type="text"
                  value={customSenderName}
                  onChange={(event) => setCustomSenderName(event.target.value)}
                  placeholder="Sender name (e.g. Abhishek Gupta)"
                  className="h-8 rounded-lg border border-slate-200 px-2.5 text-xs text-slate-900 outline-none focus:border-[#00A83F]"
                />
                <input
                  type="email"
                  value={customSenderEmail}
                  onChange={(event) => setCustomSenderEmail(event.target.value)}
                  placeholder="sender@example.com"
                  className="h-8 rounded-lg border border-slate-200 px-2.5 text-xs text-slate-900 outline-none focus:border-[#00A83F]"
                />
                <button
                  type="button"
                  disabled={saveCustomSender.isPending || !customSenderEmail.trim()}
                  onClick={() => saveCustomSender.mutate()}
                  className="h-8 rounded-lg bg-[#00A83F] px-3 text-xs font-medium text-white hover:bg-[#009437] disabled:opacity-50"
                >
                  {saveCustomSender.isPending ? "Saving..." : "Save sender"}
                </button>
              </div>
            ) : null}
          </div>

          <div className="border-b border-slate-100 pb-3">
            <div className="flex items-start gap-4">
              <span className="w-20 shrink-0 pt-1.5 text-sm text-slate-500">To</span>
              <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
                {visibleRecipients.map((email) => (
                  <span
                    key={email}
                    className="inline-flex items-center gap-1.5 rounded-full border border-[#00A83F] bg-[#EBF9F1]/40 px-3 py-0.5 text-xs font-medium text-slate-800"
                  >
                    {email}
                    <button
                      type="button"
                      onClick={() => removeRecipient(email)}
                      className="text-slate-400 hover:text-slate-700"
                      aria-label={`Remove ${email}`}
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </span>
                ))}
                {overflowCount > 0 ? (
                  <button
                    type="button"
                    onClick={() => setShowAllRecipients(true)}
                    className="rounded-full border border-[#00A83F] px-2.5 py-0.5 text-xs font-medium text-[#00A83F] hover:bg-[#EBF9F1]"
                  >
                    +{overflowCount}
                  </button>
                ) : null}
                <input
                  type="text"
                  value={draftRecipient}
                  onChange={(event) => handleDraftChange(event.target.value)}
                  onPaste={(event) => {
                    const pasted = event.clipboardData.getData("text");
                    if (pasted.trim()) {
                      event.preventDefault();
                      commitText(pasted);
                    }
                  }}
                  onBlur={commitDraft}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" || event.key === "," || event.key === "Tab") {
                      if (draftRecipient.trim()) {
                        event.preventDefault();
                        commitDraft();
                      }
                    }
                  }}
                  placeholder={parsed.valid.length === 0 ? "recipient@example.com" : "Add another email..."}
                  className="min-w-[180px] flex-1 py-1 text-sm text-slate-900 outline-none placeholder:text-slate-400"
                />
              </div>

              <input
                ref={recipientFileRef}
                type="file"
                className="hidden"
                accept=".csv,.txt,.xlsx,.xls,text/plain,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel"
                onChange={(event) => {
                  void onRecipientFile(event.target.files?.[0] ?? null);
                  event.target.value = "";
                }}
              />
              <button
                type="button"
                onClick={() => recipientFileRef.current?.click()}
                className="inline-flex shrink-0 items-center gap-1.5 pt-1 text-xs font-medium text-[#00A83F] hover:underline"
                title="Upload recipients from CSV, TXT, or Excel (.xlsx/.xls)"
              >
                <Upload className="h-3.5 w-3.5" />
                Upload List
              </button>
            </div>

            {allRecipients.valid.length > 0 || allRecipients.invalid.length > 0 || allRecipients.duplicates.length > 0 ? (
              <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 pl-24 text-xs text-slate-500">
                <span>Detected: {allRecipients.valid.length + allRecipients.invalid.length + allRecipients.duplicates.length}</span>
                <span className="font-medium text-[#00A83F]">Valid: {allRecipients.valid.length}</span>
                <span>Duplicates: {allRecipients.duplicates.length}</span>
                {allRecipients.invalid.length > 0 ? (
                  <span className="text-rose-600">
                    Invalid ({allRecipients.invalid.length}): {allRecipients.invalid.slice(0, 3).join(", ")}
                  </span>
                ) : null}
                {listFileName ? (
                  <span className="inline-flex items-center gap-1 rounded-md bg-slate-100 px-2 py-0.5 text-slate-600">
                    {listFileName}
                    <button
                      type="button"
                      aria-label="Remove uploaded list"
                      onClick={() => {
                        setRecipientText("");
                        setDraftRecipient("");
                        setListFileName(null);
                        setShowAllRecipients(false);
                      }}
                      className="text-slate-400 hover:text-rose-600"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </span>
                ) : null}
                <button
                  type="button"
                  onClick={() => {
                    setRecipientText("");
                    setDraftRecipient("");
                    setListFileName(null);
                    setShowAllRecipients(false);
                  }}
                  className="text-rose-600 hover:underline"
                >
                  Clear all
                </button>
              </div>
            ) : null}
          </div>

          <div className="flex items-center gap-4 border-b border-slate-100 pb-3">
            <span className="w-20 shrink-0 text-sm text-slate-500">Subject</span>
            <div className="flex-1">
              <input
                {...form.register("subject")}
                placeholder="Subject"
                className="w-full text-sm text-slate-900 outline-none placeholder:text-slate-400"
              />
              {form.formState.errors.subject?.message ? (
                <p className="mt-1 text-xs text-rose-600">{form.formState.errors.subject.message}</p>
              ) : null}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-6 py-1">
            <label className="flex items-center gap-3 text-sm text-slate-700" title="Delay in milliseconds">
              <span>Delay between 2 emails</span>
              <input
                type="number"
                min={0}
                placeholder="00"
                {...form.register("delayBetweenEmails")}
                className="h-9 w-24 rounded-lg border border-slate-200 px-2.5 text-center text-sm text-slate-900 outline-none placeholder:text-slate-400 focus:border-[#00A83F]"
              />
            </label>
            <label className="flex items-center gap-3 text-sm text-slate-700">
              <span>Hourly Limit</span>
              <input
                type="number"
                min={1}
                placeholder="00"
                {...form.register("hourlyLimit")}
                className="h-9 w-20 rounded-lg border border-slate-200 px-2.5 text-center text-sm text-slate-900 outline-none placeholder:text-slate-400 focus:border-[#00A83F]"
              />
            </label>
            <span className="text-xs text-slate-400">
              Start: {new Date(form.watch("startTime") || Date.now()).toLocaleString()}
            </span>
          </div>

          <div className="rounded-2xl border border-slate-100 bg-[#FAFAFB] p-4">
            <textarea
              {...bodyField}
              ref={(node) => {
                bodyField.ref(node);
                bodyRef.current = node;
              }}
              onChange={(event) => {
                bodyField.onChange(event);
                updateBodyText(event.target.value);
              }}
              placeholder="Type Your Reply..."
              className="min-h-[200px] w-full resize-y bg-transparent text-sm text-slate-800 outline-none placeholder:text-slate-400"
            />
            {form.formState.errors.body?.message ? (
              <p className="mb-2 text-xs text-rose-600">{form.formState.errors.body.message}</p>
            ) : null}

            {attachments.length > 0 ? (
              <div className="mb-3 flex flex-wrap gap-2 border-t border-slate-200/70 pt-3">
                {attachments.map((file, index) => (
                  <div
                    key={`${file.filename}-${index}`}
                    className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-700"
                  >
                    <FileText className="h-3.5 w-3.5 text-[#00A83F]" />
                    <span className="max-w-[180px] truncate font-medium">{file.filename}</span>
                    <span className="text-slate-400">{formatBytes(file.size)}</span>
                    <button
                      type="button"
                      onClick={() => setAttachments((prev) => prev.filter((_, idx) => idx !== index))}
                      className="text-slate-400 hover:text-rose-600"
                      aria-label={`Remove attachment ${file.filename}`}
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            ) : null}

            <div className="mt-2 inline-flex flex-wrap items-center gap-1 rounded-xl border border-slate-200/70 bg-white px-2 py-1 text-slate-500">
              <ToolbarButton
                label="Undo"
                onClick={() => {
                  if (historyIndex > 0) {
                    const nextIndex = historyIndex - 1;
                    setHistoryIndex(nextIndex);
                    form.setValue("body", bodyHistory[nextIndex] ?? "");
                  }
                }}
              >
                <Undo2 className="h-3.5 w-3.5" />
              </ToolbarButton>
              <ToolbarButton
                label="Redo"
                onClick={() => {
                  if (historyIndex < bodyHistory.length - 1) {
                    const nextIndex = historyIndex + 1;
                    setHistoryIndex(nextIndex);
                    form.setValue("body", bodyHistory[nextIndex] ?? "");
                  }
                }}
              >
                <Redo2 className="h-3.5 w-3.5" />
              </ToolbarButton>
              <span className="mx-1 h-4 w-px bg-slate-200" />
              <ToolbarButton label="Bold" onClick={() => wrapSelection("**")}>
                <Bold className="h-3.5 w-3.5" />
              </ToolbarButton>
              <ToolbarButton label="Italic" onClick={() => wrapSelection("_")}>
                <Italic className="h-3.5 w-3.5" />
              </ToolbarButton>
              <ToolbarButton label="Underline" onClick={() => wrapSelection("__")}>
                <Underline className="h-3.5 w-3.5" />
              </ToolbarButton>
              <span className="mx-1 h-4 w-px bg-slate-200" />
              <ToolbarButton label="Bullet list" onClick={() => wrapSelection("\n- ", "")}>
                <List className="h-3.5 w-3.5" />
              </ToolbarButton>
              <ToolbarButton label="Quote" onClick={() => wrapSelection("\n> ", "")}>
                <Quote className="h-3.5 w-3.5" />
              </ToolbarButton>
              <span className="mx-1 h-4 w-px bg-slate-200" />
              <ToolbarButton label="Attach file" onClick={() => attachmentInputRef.current?.click()}>
                <Paperclip className="h-3.5 w-3.5 text-[#00A83F]" />
              </ToolbarButton>
            </div>
          </div>
        </div>
      </form>
    </div>
  );
}

function ToolbarButton({
  label,
  onClick,
  children,
}: {
  label: string;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      onClick={onClick}
      className="rounded-md p-1.5 transition hover:bg-slate-100 hover:text-slate-800"
    >
      {children}
    </button>
  );
}

async function fileToAttachment(file: File): Promise<EmailAttachment> {
  const buffer = await file.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return {
    filename: file.name,
    contentType: file.type || "application/octet-stream",
    contentBase64: btoa(binary),
    size: file.size,
  };
}

function formatBytes(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function toLocalInput(date: Date) {
  const copy = new Date(date.getTime() - date.getTimezoneOffset() * 60000);
  return copy.toISOString().slice(0, 16);
}

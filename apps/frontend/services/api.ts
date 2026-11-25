import axios from "axios";
import type {
  AuthUser,
  Campaign,
  EmailAttachment,
  EmailRow,
  EmailStats,
  Page,
  ScheduleResponse,
  Sender,
  SlackStatus,
} from "@/types/api";

const baseURL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000";

export const http = axios.create({
  baseURL,
  withCredentials: true,
});

export const api = {
  baseURL,
  providers: () => http.get<{ google: boolean; dev: boolean }>("/api/auth/providers").then((r) => r.data),
  me: () => http.get<{ user: AuthUser }>("/api/auth/me").then((r) => r.data.user),
  register: (email: string, password: string, name?: string) =>
    http.post<{ user: AuthUser }>("/api/auth/register", { email, password, name }).then((r) => r.data.user),
  login: (email: string, password: string) =>
    http.post<{ user: AuthUser }>("/api/auth/login", { email, password }).then((r) => r.data.user),
  devLogin: (email: string, name?: string) =>
    http.post<{ user: AuthUser }>("/api/auth/dev-login", { email, name }).then((r) => r.data.user),
  logout: () => http.post("/api/auth/logout").then((r) => r.data),
  stats: () => http.get<EmailStats>("/api/emails/stats").then((r) => r.data),
  campaigns: (params?: { page?: number; pageSize?: number }) =>
    http.get<Page<Campaign>>("/api/campaigns", { params }).then((r) => r.data),
  scheduled: (params: Record<string, string | number | undefined>) =>
    http.get<Page<EmailRow>>("/api/emails/scheduled", { params }).then((r) => r.data),
  sent: (params: Record<string, string | number | undefined>) =>
    http.get<Page<EmailRow>>("/api/emails/sent", { params }).then((r) => r.data),
  search: (params: Record<string, string | number | undefined>) =>
    http.get<Page<EmailRow>>("/api/emails/search", { params }).then((r) => r.data),
  emailById: (id: string) => http.get<{ email: EmailRow }>(`/api/emails/${id}`).then((r) => r.data.email),
  deleteEmail: (id: string) => http.delete<{ deleted: boolean }>(`/api/emails/${id}`).then((r) => r.data),
  senders: () => http.get<{ data: Sender[] }>("/api/senders").then((r) => r.data.data),
  createSender: (body: { email: string; name: string; hourlyLimit?: number; minimumDelay?: number }) =>
    http.post<{ sender: Sender }>("/api/senders", body).then((r) => r.data.sender),
  updateSender: (
    id: string,
    body: { name?: string; hourlyLimit?: number; minimumDelay?: number; smtpHost?: string; smtpPort?: number; smtpUser?: string; smtpPass?: string },
  ) => http.patch<{ sender: Sender }>(`/api/senders/${id}`, body).then((r) => r.data.sender),
  deleteSender: (id: string) => http.delete<{ deleted: boolean }>(`/api/senders/${id}`).then((r) => r.data),
  slack: () => http.get<SlackStatus>("/api/integrations/slack").then((r) => r.data),
  disconnectSlack: () => http.delete("/api/integrations/slack").then((r) => r.data),
  schedule: (body: {
    subject: string;
    body: string;
    recipients: string[];
    startTime: string;
    delayBetweenEmails: number;
    hourlyLimit: number;
    senderId: string;
    idempotencyKey: string;
    attachments?: EmailAttachment[];
  }) => http.post<ScheduleResponse>("/api/emails/schedule", body).then((r) => r.data),
};

export function errorMessage(error: unknown) {
  if (axios.isAxiosError(error)) {
    const message = error.response?.data?.error?.message;
    if (typeof message === "string") return message;
    return error.message;
  }
  if (error instanceof Error) return error.message;
  return "Something went wrong";
}

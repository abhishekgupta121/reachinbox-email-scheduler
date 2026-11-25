export type AuthUser = {
  id: string;
  name: string | null;
  email: string;
  avatar: string | null;
  createdAt: string;
};

export type Sender = {
  id: string;
  email: string;
  name: string;
  smtpHost: string | null;
  smtpPort: number | null;
  smtpUser: string | null;
  hasSmtpPassword: boolean;
  hourlyLimit: number;
  minimumDelay: number;
  createdAt: string;
};

export type Campaign = {
  id: string;
  subject: string;
  body: string;
  startTime: string;
  delayBetweenEmails: number;
  hourlyLimit: number;
  totalEmails: number;
  status: string;
  createdAt: string;
  updatedAt: string;
};

export type EmailRow = {
  id: string;
  campaignId?: string;
  campaignSubject?: string | null;
  senderId?: string;
  senderEmail?: string | null;
  senderName?: string | null;
  recipient: string;
  subject: string;
  body?: string;
  scheduledAt?: string;
  sentAt?: string | null;
  status: "SCHEDULED" | "PROCESSING" | "SENT" | "FAILED" | string;
  attempts?: number;
  errorMessage?: string | null;
  messageId?: string | null;
  previewUrl?: string | null;
  attachments?: Array<{ filename: string; contentType: string; size: number }>;
  createdAt?: string;
};

export type Page<T> = {
  data: T[];
  total: number;
  page: number;
  pageSize: number;
};

export type EmailStats = {
  scheduled: number;
  processing: number;
  sent: number;
  failed: number;
  queue: {
    waiting: number;
    active: number;
    delayed: number;
    failed: number;
    completed: number;
  };
};

export type SlackStatus = {
  connected: boolean;
  teamId: string | null;
  teamName: string | null;
  channel: string | null;
  connectedAt: string | null;
};

export type EmailAttachment = {
  filename: string;
  contentType: string;
  contentBase64: string;
  size: number;
};

export type ScheduleResponse = {
  campaign: {
    id: string;
    subject: string;
    totalEmails: number;
    status: string;
    startTime: string;
  };
  scheduled: number;
  duplicates: number;
  invalid: string[];
  jobsEnqueued: number;
  replayed: boolean;
};

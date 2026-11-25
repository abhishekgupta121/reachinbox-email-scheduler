import { DelayedError, UnrecoverableError, type Job } from "bullmq";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { EmailJobData } from "../src/queues/queues";

const mocks = {
  emails: new Map<string, Record<string, unknown>>(),
  sender: {
    id: "sender-1",
    userId: "user-1",
    email: "sender@example.com",
    name: "Sender",
    smtpHost: null,
    smtpPort: null,
    smtpUser: null,
    smtpPass: null,
    hourlyLimit: 200,
    minimumDelay: 2000,
    createdAt: new Date(),
    updatedAt: new Date(),
  },
  queueJobs: new Map<string, { state: string; remove: ReturnType<typeof vi.fn> }>(),
  reserveSendWindow: vi.fn(async () => 0),
  releaseSendWindow: vi.fn(async () => undefined),
  reserveHourlySlot: vi.fn(async () => ({
    allowed: true,
    count: 1,
    key: "rate:sender:sender-1:hour:0",
    windowStart: Date.parse("2026-11-24T10:00:00Z"),
  })),
  releaseHourlySlot: vi.fn(async () => undefined),
  sendEmail: vi.fn(async () => ({ messageId: "<msg-1@ethereal>", previewUrl: "https://ethereal.email/message/1" })),
  notifyRateLimitOnce: vi.fn(async () => ({ notified: true, reason: "sent" })),
  enqueueEmailJobs: vi.fn(async (jobs: unknown[]) => jobs.length),
  enqueueIndexJob: vi.fn(async (_id: string) => undefined),
  indexEmailDocument: vi.fn(async (_doc: unknown) => undefined),
};

vi.mock("../src/config/redis", () => {
  const client = {
    get: async () => null,
    set: async () => "OK",
    del: async () => 1,
    eval: async () => 0,
  };
  return {
    asRedisLike: () => client,
    getRedis: () => client,
    createRedisConnection: () => client,
    closeRedis: async () => undefined,
  };
});

vi.mock("../src/queues/rateLimiter", () => ({
  reserveSendWindow: (...args: unknown[]) => mocks.reserveSendWindow(...(args as [])),
  releaseSendWindow: (...args: unknown[]) => mocks.releaseSendWindow(...(args as [])),
  reserveHourlySlot: (...args: unknown[]) => mocks.reserveHourlySlot(...(args as [])),
  releaseHourlySlot: (...args: unknown[]) => mocks.releaseHourlySlot(...(args as [])),
}));

vi.mock("../src/services/mailer.service", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/services/mailer.service")>();
  return {
    ...actual,
    sendEmail: (...args: unknown[]) => mocks.sendEmail(...(args as [])),
  };
});

vi.mock("../src/services/slack.service", () => ({
  notifyRateLimitOnce: (...args: unknown[]) => mocks.notifyRateLimitOnce(...(args as [])),
}));

vi.mock("../src/queues/queues", () => ({
  EMAIL_QUEUE_NAME: "emailQueue",
  INDEX_QUEUE_NAME: "indexQueue",
  MAINTENANCE_QUEUE_NAME: "maintenanceQueue",
  enqueueEmailJobs: (jobs: unknown[]) => mocks.enqueueEmailJobs(jobs),
  enqueueIndexJob: (id: string) => mocks.enqueueIndexJob(id),
  getEmailQueue: () => ({
    getJob: async (jobId: string) => {
      const entry = mocks.queueJobs.get(jobId);
      if (!entry) return null;
      return {
        getState: async () => entry.state,
        remove: entry.remove,
      };
    },
  }),
}));

vi.mock("../src/integrations/elasticsearch", () => ({
  indexEmailDocument: (doc: unknown) => mocks.indexEmailDocument(doc),
}));

vi.mock("../src/lib/prisma", () => {
  const prisma = {
    scheduledEmail: {
      findUnique: async ({ where }: { where: { id: string } }) => {
        const row = mocks.emails.get(where.id);
        if (!row) return null;
        return { ...row, sender: mocks.sender, campaign: { subject: "Campaign", attachments: row.attachments ?? null } };
      },
      findMany: async ({ where }: { where: Record<string, unknown> }) =>
        Array.from(mocks.emails.values()).filter((row) => {
          if (where.status && row.status !== where.status) return false;
          if ("messageId" in where && where.messageId === null && row.messageId !== null) return false;
          if ("indexedAt" in where && where.indexedAt === null && row.indexedAt !== null) return false;
          return true;
        }),
      updateMany: async ({
        where,
        data,
      }: {
        where: {
          id: string;
          messageId?: null;
          status?: string | { in: string[] };
          OR?: Array<{ status?: string; lockedAt?: null | { lt: Date } }>;
        };
        data: Record<string, unknown>;
      }) => {
        const row = mocks.emails.get(where.id);
        if (!row) return { count: 0 };
        if (where.messageId === null && row.messageId !== null) return { count: 0 };
        if (typeof where.status === "string" && row.status !== where.status) return { count: 0 };
        if (
          where.status &&
          typeof where.status === "object" &&
          where.status.in &&
          !where.status.in.includes(row.status as string)
        ) {
          return { count: 0 };
        }
        if (where.OR) {
          const matched = where.OR.some((clause) => {
            if (clause.status && row.status !== clause.status) return false;
            if (clause.lockedAt === null && row.lockedAt !== null) return false;
            if (
              clause.lockedAt &&
              typeof clause.lockedAt === "object" &&
              clause.lockedAt.lt &&
              (!(row.lockedAt instanceof Date) || row.lockedAt >= clause.lockedAt.lt)
            ) {
              return false;
            }
            return true;
          });
          if (!matched) return { count: 0 };
        }
        const nextAttempts =
          typeof data.attempts === "object" && data.attempts !== null && "increment" in data.attempts
            ? Number(row.attempts ?? 0) + Number((data.attempts as { increment: number }).increment)
            : (data.attempts ?? row.attempts);
        mocks.emails.set(where.id, { ...row, ...data, attempts: nextAttempts });
        return { count: 1 };
      },
      update: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        const row = mocks.emails.get(where.id)!;
        const updated = { ...row, ...data };
        mocks.emails.set(where.id, updated);
        return updated;
      },
      groupBy: async () => {
        const counts = new Map<string, number>();
        for (const row of mocks.emails.values()) {
          const st = row.status as string;
          counts.set(st, (counts.get(st) ?? 0) + 1);
        }
        return Array.from(counts.entries()).map(([status, count]) => ({ status, _count: { _all: count } }));
      },
    },
    emailCampaign: {
      update: vi.fn(async () => ({})),
    },
  };
  return { prisma };
});

import { processEmailJob } from "../src/workers/email.worker";
import { processIndexJob } from "../src/workers/index.worker";
import { reconcileEmails } from "../src/services/recovery.service";

function makeEmail(overrides: Record<string, unknown> = {}) {
  const row = {
    id: "email-1",
    userId: "user-1",
    campaignId: "camp-1",
    senderId: "sender-1",
    recipient: "ada@example.com",
    subject: "Hello",
    body: "World",
    sequence: 0,
    scheduledAt: new Date("2026-11-24T10:00:00Z"),
    sentAt: null,
    status: "SCHEDULED",
    bullmqJobId: "email-idem-1",
    idempotencyKey: "idem-1",
    errorMessage: null,
    messageId: null,
    previewUrl: null,
    attempts: 0,
    lockedAt: null,
    indexedAt: new Date(),
    createdAt: new Date("2026-11-24T09:00:00Z"),
    updatedAt: new Date("2026-11-24T09:00:00Z"),
    ...overrides,
  };
  mocks.emails.set(row.id as string, row);
  return row;
}

function makeJob(emailId = "email-1"): Job<EmailJobData> {
  return {
    id: "email-idem-1",
    attemptsMade: 0,
    opts: { attempts: 5 },
    data: { emailId, campaignId: "camp-1", userId: "user-1", senderId: "sender-1" },
    moveToDelayed: vi.fn(async () => undefined),
  } as unknown as Job<EmailJobData>;
}

describe("email worker, recovery, and indexing", () => {
  beforeEach(() => {
    mocks.emails.clear();
    mocks.queueJobs.clear();
    mocks.reserveSendWindow.mockReset().mockResolvedValue(0);
    mocks.releaseSendWindow.mockReset().mockResolvedValue(undefined);
    mocks.reserveHourlySlot.mockReset().mockResolvedValue({
      allowed: true,
      count: 1,
      key: "rate:sender:sender-1:hour:0",
      windowStart: Date.parse("2026-11-24T10:00:00Z"),
    });
    mocks.releaseHourlySlot.mockReset().mockResolvedValue(undefined);
    mocks.sendEmail.mockReset().mockResolvedValue({
      messageId: "<msg-1@ethereal>",
      previewUrl: "https://ethereal.email/message/1",
    });
    mocks.notifyRateLimitOnce.mockReset().mockResolvedValue({ notified: true, reason: "sent" });
    mocks.enqueueEmailJobs.mockReset().mockImplementation(async (jobs: unknown[]) => {
      for (const item of jobs as Array<{ emailId: string; idempotencyKey: string }>) {
        const row = mocks.emails.get(item.emailId);
        const jobId = (row?.bullmqJobId as string | undefined) ?? `email-${item.idempotencyKey}`;
        mocks.queueJobs.set(jobId, { state: "delayed", remove: vi.fn() });
      }
      return jobs.length;
    });
    mocks.enqueueIndexJob.mockReset().mockResolvedValue(undefined);
    mocks.indexEmailDocument.mockReset().mockResolvedValue(undefined);
  });

  it("forwards campaign attachments to SMTP when present", async () => {
    const attachments = [
      {
        filename: "resume.pdf",
        contentType: "application/pdf",
        contentBase64: Buffer.from("%PDF-1.4").toString("base64"),
        size: 8,
      },
    ];
    makeEmail({ attachments });
    await processEmailJob(makeJob(), "token-1");
    expect(mocks.sendEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        attachments,
      }),
    );
  });

  it("skips emails already marked SENT without calling SMTP", async () => {
    makeEmail({ status: "SENT", messageId: "<existing@ethereal>" });
    await processEmailJob(makeJob(), "token-1");
    expect(mocks.sendEmail).not.toHaveBeenCalled();
  });

  it("prevents duplicate SMTP sends when concurrent workers process the same email", async () => {
    makeEmail();
    mocks.sendEmail.mockImplementationOnce(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
      return { messageId: "<msg-concurrent>", previewUrl: "https://ethereal.email/message/2" };
    });

    const job1 = makeJob();
    const job2 = makeJob();
    const results = await Promise.allSettled([
      processEmailJob(job1, "tok-1"),
      processEmailJob(job2, "tok-2"),
    ]);

    expect(results.every((r) => r.status === "fulfilled" || r.reason instanceof DelayedError)).toBe(true);
    expect(mocks.sendEmail).toHaveBeenCalledTimes(1);
    expect(mocks.emails.get("email-1")?.status).toBe("SENT");
  });

  it("releases hourly slot on retryable SMTP failure and marks FAILED on 550 permanent error", async () => {
    makeEmail();
    mocks.sendEmail.mockRejectedValueOnce(new Error("connect ETIMEDOUT"));
    await expect(processEmailJob(makeJob(), "tok-1")).rejects.toThrow("ETIMEDOUT");
    expect(mocks.releaseHourlySlot).toHaveBeenCalledTimes(1);
    expect(mocks.emails.get("email-1")?.status).toBe("SCHEDULED");

    mocks.releaseHourlySlot.mockClear();
    mocks.sendEmail.mockRejectedValueOnce(Object.assign(new Error("User unknown"), { responseCode: 550 }));
    await expect(processEmailJob(makeJob(), "tok-1")).rejects.toBeInstanceOf(UnrecoverableError);
    expect(mocks.releaseHourlySlot).not.toHaveBeenCalled();
    expect(mocks.emails.get("email-1")?.status).toBe("FAILED");
  });

  it("reschedules with DelayedError and notifies Slack when hourly limit is reached", async () => {
    makeEmail({ sequence: 205 });
    mocks.reserveHourlySlot.mockResolvedValueOnce({
      allowed: false,
      count: 200,
      key: "rate:sender:sender-1:hour:0",
      windowStart: Date.parse("2026-11-24T10:00:00Z"),
    });

    const job = makeJob();
    await expect(processEmailJob(job, "tok-1")).rejects.toBeInstanceOf(DelayedError);
    expect(mocks.releaseSendWindow).toHaveBeenCalledWith(expect.anything(), "sender-1");
    expect(mocks.notifyRateLimitOnce).toHaveBeenCalledTimes(1);
    expect(job.moveToDelayed).toHaveBeenCalledTimes(1);
    expect(mocks.emails.get("email-1")?.status).toBe("SCHEDULED");
  });

  it("reconciles missing scheduled jobs and stale processing rows without touching sent or active jobs", async () => {
    makeEmail({ id: "sent-1", status: "SENT", messageId: "<done>", bullmqJobId: "j-sent" });
    makeEmail({ id: "sched-ok", status: "SCHEDULED", bullmqJobId: "j-ok" });
    makeEmail({ id: "sched-missing", status: "SCHEDULED", bullmqJobId: "j-missing" });
    makeEmail({
      id: "proc-stale",
      status: "PROCESSING",
      lockedAt: new Date(Date.now() - 10 * 60_000),
      bullmqJobId: "j-stale",
      indexedAt: null,
    });
    makeEmail({
      id: "proc-active",
      status: "PROCESSING",
      lockedAt: new Date(Date.now() - 10 * 60_000),
      bullmqJobId: "j-active",
    });

    mocks.queueJobs.set("j-ok", { state: "delayed", remove: vi.fn() });
    mocks.queueJobs.set("j-active", { state: "active", remove: vi.fn() });

    const result = await reconcileEmails("test");
    expect(result.repaired).toBe(2);
    expect(result.indexBackfill).toBe(1);
    expect(mocks.enqueueEmailJobs).toHaveBeenCalledTimes(2);
    const requeuedIds = mocks.enqueueEmailJobs.mock.calls.map(
      (call) => (call[0] as Array<{ emailId: string }>)[0]?.emailId,
    );
    expect(requeuedIds).toEqual(["proc-stale", "sched-missing"]);
    expect(mocks.emails.get("proc-stale")?.status).toBe("SCHEDULED");
    expect(mocks.emails.get("sent-1")?.status).toBe("SENT");
    expect(mocks.enqueueIndexJob).toHaveBeenCalledWith("proc-stale");
  });

  it("indexes email documents in Elasticsearch and updates indexedAt", async () => {
    makeEmail({ id: "email-es", status: "SENT", sentAt: new Date("2026-11-24T10:01:00Z"), indexedAt: null });
    await processIndexJob({ data: { emailId: "email-es" } });
    expect(mocks.indexEmailDocument).toHaveBeenCalledWith(
      expect.objectContaining({
        id: "email-es",
        status: "SENT",
        recipient: "ada@example.com",
      }),
    );
    expect(mocks.emails.get("email-es")?.indexedAt).toBeInstanceOf(Date);
  });
});

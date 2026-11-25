import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "@prisma/client";
import { AppError } from "../src/lib/errors";
import type { RedisLike } from "../src/config/redis";
import { scheduleCampaign } from "../src/services/schedule.service";

const enqueueEmailJobs = vi.fn(async (jobs: unknown[]) => jobs.length);
const enqueueIndexJobs = vi.fn(async (_ids: string[]) => undefined);

vi.mock("../src/queues/queues", () => ({
  enqueueEmailJobs: (jobs: unknown[]) => enqueueEmailJobs(jobs),
  enqueueIndexJobs: (ids: string[]) => enqueueIndexJobs(ids),
}));

describe("scheduleCampaign", () => {
  beforeEach(() => {
    enqueueEmailJobs.mockClear();
    enqueueIndexJobs.mockClear();
  });

  it("persists a campaign and enqueues one delayed job per recipient", async () => {
    const redis = memoryRedis();
    const prisma = memoryPrisma();
    const summary = await scheduleCampaign({ prisma, redis }, "user-1", {
      subject: "Hello",
      body: "World",
      recipients: ["a@example.com", "A@example.com", "b@example.com"],
      startTime: new Date("2027-06-01T12:00:00.000Z"),
      delayBetweenEmails: 2000,
      hourlyLimit: 200,
      senderId: "sender-1",
      idempotencyKey: "idem-key-123",
    });

    expect(summary.scheduled).toBe(2);
    expect(summary.duplicates).toBe(1);
    expect(summary.jobsEnqueued).toBe(2);
    expect(enqueueEmailJobs).toHaveBeenCalledTimes(1);
    const jobs = enqueueEmailJobs.mock.calls[0]?.[0] as Array<{ delayMs: number; sequence: number }>;
    expect(jobs).toHaveLength(2);
    expect(jobs[0]?.sequence).toBe(0);
    expect(jobs[1]?.sequence).toBe(1);
    expect(jobs[1]!.delayMs - jobs[0]!.delayMs).toBe(2000);
    expect(enqueueIndexJobs).toHaveBeenCalledTimes(1);
    const indexedIds = enqueueIndexJobs.mock.calls[0]?.[0] as unknown as string[];
    expect(indexedIds).toHaveLength(2);
  });

  it("returns the original campaign when the same idempotency key is replayed", async () => {
    const redis = memoryRedis();
    const prisma = memoryPrisma();
    const input = {
      subject: "Hello",
      body: "World",
      recipients: ["a@example.com"],
      startTime: new Date("2027-06-01T12:00:00.000Z"),
      delayBetweenEmails: 2000,
      hourlyLimit: 200,
      senderId: "sender-1",
      idempotencyKey: "idem-key-456",
    };
    const first = await scheduleCampaign({ prisma, redis }, "user-1", input);
    const second = await scheduleCampaign({ prisma, redis }, "user-1", input);
    expect(second.replayed).toBe(true);
    expect(second.campaign.id).toBe(first.campaign.id);
    expect(prisma.emailCampaign.create).toHaveBeenCalledTimes(1);
  });

  it("rejects invalid recipients before writing", async () => {
    const prisma = memoryPrisma();
    await expect(
      scheduleCampaign({ prisma, redis: memoryRedis() }, "user-1", {
        subject: "Hello",
        body: "World",
        recipients: ["not-an-email"],
        startTime: new Date("2027-06-01T12:00:00.000Z"),
        delayBetweenEmails: 2000,
        hourlyLimit: 200,
        senderId: "sender-1",
      }),
    ).rejects.toBeInstanceOf(AppError);
    expect(prisma.emailCampaign.create).not.toHaveBeenCalled();
  });
});

function memoryRedis(): RedisLike {
  const values = new Map<string, string>();
  return {
    async get(key) {
      return values.get(key) ?? null;
    },
    async set(key, value) {
      values.set(key, value);
      return "OK";
    },
    async del() {
      return 1;
    },
    async eval() {
      return [1, 1];
    },
  };
}

function memoryPrisma() {
  const campaigns: Array<Record<string, unknown>> = [];
  const emails: Array<Record<string, unknown>> = [];
  let campaignSeq = 0;
  const prisma = {
    emailSender: {
      findFirst: vi.fn(async () => ({
        id: "sender-1",
        userId: "user-1",
        email: "from@example.com",
        name: "From",
        minimumDelay: 1000,
        hourlyLimit: 50,
      })),
    },
    emailCampaign: {
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        campaignSeq += 1;
        const row = {
          id: `campaign-${campaignSeq}`,
          createdAt: new Date("2026-11-24T00:00:00.000Z"),
          updatedAt: new Date("2026-11-24T00:00:00.000Z"),
          ...data,
        };
        campaigns.push(row);
        return row;
      }),
      findFirst: vi.fn(async ({ where }: { where: { id: string; userId: string } }) => {
        return campaigns.find((row) => row.id === where.id && row.userId === where.userId) ?? null;
      }),
    },
    scheduledEmail: {
      createManyAndReturn: vi.fn(async ({ data }: { data: Array<Record<string, unknown>> }) => {
        return data.map((row, index) => {
          const stored = { ...row, id: `email-${emails.length + index + 1}` };
          emails.push(stored);
          return stored;
        });
      }),
      findMany: vi.fn(async ({ where }: { where: { campaignId: string } }) => {
        return emails.filter((row) => row.campaignId === where.campaignId);
      }),
    },
    $transaction: async (fn: (tx: unknown) => Promise<unknown>) => fn(prisma),
  };
  return prisma as unknown as PrismaClient & {
    emailCampaign: { create: ReturnType<typeof vi.fn> };
  };
}

import { beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import { resetEnvCache } from "../src/config/env";
import { signSession } from "../src/lib/jwt";
import { SESSION_COOKIE } from "../src/middleware/auth";

const state = {
  users: new Map<string, Record<string, unknown>>(),
  senders: new Map<string, Record<string, unknown>>(),
  campaigns: new Map<string, Record<string, unknown>>(),
  emails: new Map<string, Record<string, unknown>>(),
  slacks: new Map<string, Record<string, unknown>>(),
  redis: new Map<string, string>(),
  enqueueEmailJobs: vi.fn(async (jobs: unknown[]) => jobs.length),
  enqueueIndexJobs: vi.fn(async (_ids: string[]) => undefined),
  searchEmailDocuments: vi.fn(async (input: Record<string, unknown>) => ({
    data: [],
    total: 0,
    page: Number(input.page ?? 1),
    pageSize: Number(input.pageSize ?? 20),
  })),
  pingElasticsearch: vi.fn(async () => true),
  seq: 0,
};

function nextId(prefix: string) {
  state.seq += 1;
  return `${prefix}-${state.seq}`;
}

vi.mock("../src/config/redis", () => {
  const client = {
    get: async (k: string) => state.redis.get(k) ?? null,
    set: async (k: string, v: string) => {
      state.redis.set(k, v);
      return "OK";
    },
    del: async (...keys: string[]) => {
      keys.forEach((k) => state.redis.delete(k));
      return keys.length;
    },
    eval: async () => [1, 1],
    ping: async () => "PONG",
  };
  return {
    asRedisLike: () => client,
    getRedis: () => client,
    createRedisConnection: () => client,
    closeRedis: async () => undefined,
  };
});

vi.mock("../src/queues/queues", () => {
  const mockQueue = (name: string) => ({
    name,
    getJobCounts: async () => ({ waiting: 1, active: 0, delayed: 2, failed: 0, completed: 3 }),
    getJob: async () => null,
    close: async () => undefined,
  });
  return {
    EMAIL_QUEUE_NAME: "emailQueue",
    INDEX_QUEUE_NAME: "indexQueue",
    MAINTENANCE_QUEUE_NAME: "maintenanceQueue",
    getEmailQueue: () => mockQueue("emailQueue"),
    getIndexQueue: () => mockQueue("indexQueue"),
    getMaintenanceQueue: () => mockQueue("maintenanceQueue"),
    enqueueEmailJobs: (jobs: unknown[]) => state.enqueueEmailJobs(jobs),
    enqueueIndexJob: vi.fn(async () => undefined),
    enqueueIndexJobs: (ids: string[]) => state.enqueueIndexJobs(ids),
    closeQueues: async () => undefined,
  };
});

vi.mock("@bull-board/api", () => ({
  createBullBoard: vi.fn(),
}));
vi.mock("@bull-board/api/bullMQAdapter", () => ({
  BullMQAdapter: class {
    constructor(public queue: unknown) {}
  },
}));
vi.mock("@bull-board/express", () => ({
  ExpressAdapter: class {
    setBasePath() {}
    getRouter() {
      return (_req: unknown, res: { status: (c: number) => { json: (b: unknown) => void } }) => {
        res.status(200).json({ ok: true, dashboard: "bull-board" });
      };
    }
  },
}));

vi.mock("../src/integrations/elasticsearch", () => ({
  EMAIL_INDEX: "reachinbox-emails",
  ensureEmailIndex: vi.fn(async () => undefined),
  indexEmailDocument: vi.fn(async () => undefined),
  deleteEmailDocument: vi.fn(async () => undefined),
  searchEmailDocuments: (input: Record<string, unknown>) => state.searchEmailDocuments(input),
  pingElasticsearch: () => state.pingElasticsearch(),
}));

vi.mock("../src/lib/prisma", () => {
  const prisma = {
    $queryRaw: async () => [1],
    $transaction: async (arg: unknown) => {
      if (typeof arg === "function") return (arg as (tx: unknown) => Promise<unknown>)(prisma);
      if (Array.isArray(arg)) return Promise.all(arg);
      return arg;
    },
    user: {
      findUnique: async ({ where }: { where: { id?: string; email?: string; googleId?: string } }) => {
        for (const u of state.users.values()) {
          if (where.id && u.id === where.id) return u;
          if (where.email && u.email === where.email) return u;
          if (where.googleId && u.googleId === where.googleId) return u;
        }
        return null;
      },
      create: async ({ data }: { data: Record<string, unknown> }) => {
        const now = new Date();
        const user = { id: nextId("user"), createdAt: now, updatedAt: now, ...data };
        state.users.set(user.id as string, user);
        return user;
      },
      update: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        const existing = state.users.get(where.id)!;
        const updated = { ...existing, ...data, updatedAt: new Date() };
        state.users.set(where.id, updated);
        return updated;
      },
    },
    emailSender: {
      findFirst: async ({ where }: { where: { id?: string; userId?: string } }) => {
        for (const s of state.senders.values()) {
          if (where.id && s.id !== where.id) continue;
          if (where.userId && s.userId !== where.userId) continue;
          return s;
        }
        return null;
      },
      findMany: async ({ where }: { where: { userId: string } }) =>
        Array.from(state.senders.values()).filter((s) => s.userId === where.userId),
      create: async ({ data }: { data: Record<string, unknown> }) => {
        for (const s of state.senders.values()) {
          if (s.userId === data.userId && s.email === data.email) {
            throw Object.assign(new Error("Unique"), { code: "P2002" });
          }
        }
        const now = new Date();
        const sender = {
          id: nextId("sender"),
          smtpHost: null,
          smtpPort: null,
          smtpUser: null,
          smtpPass: null,
          hourlyLimit: 200,
          minimumDelay: 2000,
          createdAt: now,
          updatedAt: now,
          ...data,
        };
        state.senders.set(sender.id as string, sender);
        return sender;
      },
      update: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        const existing = state.senders.get(where.id)!;
        const updated = { ...existing, ...data, updatedAt: new Date() };
        state.senders.set(where.id, updated);
        return updated;
      },
      delete: async ({ where }: { where: { id: string } }) => {
        const existing = state.senders.get(where.id);
        state.senders.delete(where.id);
        return existing;
      },
    },
    emailCampaign: {
      create: async ({ data }: { data: Record<string, unknown> }) => {
        for (const c of state.campaigns.values()) {
          if (data.idempotencyKey && c.userId === data.userId && c.idempotencyKey === data.idempotencyKey) {
            throw Object.assign(new Error("Unique"), { code: "P2002" });
          }
        }
        const now = new Date();
        const campaign = { id: nextId("camp"), createdAt: now, updatedAt: now, ...data };
        state.campaigns.set(campaign.id as string, campaign);
        return campaign;
      },
      findFirst: async ({ where }: { where: { id?: string; userId?: string; idempotencyKey?: string } }) => {
        for (const c of state.campaigns.values()) {
          if (where.id && c.id !== where.id) continue;
          if (where.userId && c.userId !== where.userId) continue;
          if (where.idempotencyKey && c.idempotencyKey !== where.idempotencyKey) continue;
          return c;
        }
        return null;
      },
      count: async ({ where }: { where: { userId: string } }) =>
        Array.from(state.campaigns.values()).filter((c) => c.userId === where.userId).length,
      findMany: async ({ where }: { where: { userId: string } }) =>
        Array.from(state.campaigns.values()).filter((c) => c.userId === where.userId),
      deleteMany: async ({ where }: { where: { id?: string; userId?: string } }) => {
        let count = 0;
        for (const [id, c] of state.campaigns.entries()) {
          if (where.id && c.id !== where.id) continue;
          if (where.userId && c.userId !== where.userId) continue;
          state.campaigns.delete(id);
          count += 1;
        }
        return { count };
      },
    },
    scheduledEmail: {
      createManyAndReturn: async ({ data }: { data: Array<Record<string, unknown>> }) => {
        const now = new Date();
        return data.map((row) => {
          const email = {
            id: nextId("email"),
            sentAt: null,
            errorMessage: null,
            messageId: null,
            previewUrl: null,
            attempts: 0,
            lockedAt: null,
            indexedAt: null,
            createdAt: now,
            updatedAt: now,
            ...row,
          };
          state.emails.set(email.id as string, email);
          return email;
        });
      },
      findMany: async ({ where }: { where: Record<string, unknown> }) =>
        Array.from(state.emails.values())
          .filter((e) => {
            if (where.userId && e.userId !== where.userId) return false;
            if (where.campaignId && e.campaignId !== where.campaignId) return false;
            const st = where.status as { in?: string[] } | string | undefined;
            if (typeof st === "string" && e.status !== st) return false;
            if (st && typeof st === "object" && st.in && !st.in.includes(e.status as string)) return false;
            return true;
          })
          .map((e) => ({
            ...e,
            campaign: state.campaigns.get(e.campaignId as string),
            sender: state.senders.get(e.senderId as string),
          })),
      count: async ({ where }: { where: Record<string, unknown> }) =>
        Array.from(state.emails.values()).filter((e) => {
          if (where.userId && e.userId !== where.userId) return false;
          if (where.senderId && e.senderId !== where.senderId) return false;
          if (where.campaignId && e.campaignId !== where.campaignId) return false;
          const st = where.status as { in?: string[] } | string | undefined;
          if (typeof st === "string" && e.status !== st) return false;
          if (st && typeof st === "object" && st.in && !st.in.includes(e.status as string)) return false;
          return true;
        }).length,
      deleteMany: async ({ where }: { where: { senderId?: string; userId?: string } }) => {
        let count = 0;
        for (const [id, e] of state.emails.entries()) {
          if (where.senderId && e.senderId !== where.senderId) continue;
          if (where.userId && e.userId !== where.userId) continue;
          state.emails.delete(id);
          count += 1;
        }
        return { count };
      },
      delete: async ({ where }: { where: { id: string } }) => {
        const existing = state.emails.get(where.id);
        state.emails.delete(where.id);
        return existing;
      },
      findFirst: async ({ where }: { where: { id: string; userId: string } }) => {
        const e = state.emails.get(where.id);
        if (!e || e.userId !== where.userId) return null;
        return {
          ...e,
          campaign: state.campaigns.get(e.campaignId as string),
          sender: state.senders.get(e.senderId as string),
        };
      },
      groupBy: async ({ where }: { where: { userId?: string; campaignId?: string } }) => {
        const counts = new Map<string, number>();
        for (const e of state.emails.values()) {
          if (where.userId && e.userId !== where.userId) continue;
          if (where.campaignId && e.campaignId !== where.campaignId) continue;
          const st = e.status as string;
          counts.set(st, (counts.get(st) ?? 0) + 1);
        }
        return Array.from(counts.entries()).map(([status, count]) => ({
          status,
          _count: { _all: count },
        }));
      },
    },
    slackIntegration: {
      findUnique: async ({ where }: { where: { userId: string } }) => state.slacks.get(where.userId) ?? null,
      deleteMany: async ({ where }: { where: { userId: string } }) => {
        const existed = state.slacks.delete(where.userId);
        return { count: existed ? 1 : 0 };
      },
    },
  };
  return { prisma, disconnectPrisma: async () => undefined };
});

import { createApp } from "../src/app";

describe("REST API integration", () => {
  beforeEach(() => {
    state.users.clear();
    state.senders.clear();
    state.campaigns.clear();
    state.emails.clear();
    state.slacks.clear();
    state.redis.clear();
    state.enqueueEmailJobs.mockClear();
    state.enqueueIndexJobs.mockClear();
    state.searchEmailDocuments.mockClear();
    state.seq = 0;
    process.env.ADMIN_USER = "admin";
    process.env.ADMIN_PASSWORD = "test-admin-password";
    resetEnvCache();
  });

  it("reports health across postgres, redis, and elasticsearch", async () => {
    const app = createApp();
    const res = await request(app).get("/api/health");
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      status: "ok",
      checks: { postgres: "up", redis: "up", elasticsearch: "up" },
    });
  });

  it("supports email/password signup and login with hashed passwords", async () => {
    const app = createApp();
    const signup = await request(app)
      .post("/api/auth/register")
      .send({ name: "Grace", email: "grace@example.com", password: "strong-password-123" });
    expect(signup.status).toBe(201);
    expect(signup.body.user.email).toBe("grace@example.com");

    const duplicate = await request(app)
      .post("/api/auth/register")
      .send({ email: "grace@example.com", password: "strong-password-123" });
    expect(duplicate.status).toBe(409);

    const wrongPass = await request(app)
      .post("/api/auth/login")
      .send({ email: "grace@example.com", password: "wrong-password" });
    expect(wrongPass.status).toBe(401);

    const goodLogin = await request(app)
      .post("/api/auth/login")
      .send({ email: "grace@example.com", password: "strong-password-123" });
    expect(goodLogin.status).toBe(200);
    expect(goodLogin.body.user.email).toBe("grace@example.com");
  });

  it("supports dev login, /me, sender management, scheduling, idempotency, and ownership checks", async () => {
    const app = createApp();
    const agent = request.agent(app);

    const login = await agent.post("/api/auth/dev-login").send({ email: "ada@example.com", name: "Ada" });
    expect(login.status).toBe(200);
    expect(login.body.user.email).toBe("ada@example.com");

    const me = await agent.get("/api/auth/me");
    expect(me.status).toBe(200);
    expect(me.body.user.email).toBe("ada@example.com");

    const sendersRes = await agent.get("/api/senders");
    expect(sendersRes.status).toBe(200);
    expect(sendersRes.body.data).toHaveLength(1);
    const senderId = sendersRes.body.data[0].id as string;

    const patchSender = await agent
      .patch(`/api/senders/${senderId}`)
      .send({ hourlyLimit: 120, minimumDelay: 2500 });
    expect(patchSender.status).toBe(200);
    expect(patchSender.body.sender.hourlyLimit).toBe(120);

    const scheduleRes = await agent
      .post("/api/emails/schedule")
      .set("Idempotency-Key", "header-idem-1234")
      .send({
        subject: "Spring Demo",
        body: "Hello from ReachInbox",
        recipients: ["lead1@example.com", "lead2@example.com"],
        startTime: "2027-06-01T12:00:00.000Z",
        delayBetweenEmails: 2000,
        hourlyLimit: 100,
        senderId,
      });
    expect(scheduleRes.status).toBe(201);
    expect(scheduleRes.body.scheduled).toBe(2);
    expect(scheduleRes.body.replayed).toBe(false);
    expect(state.enqueueEmailJobs).toHaveBeenCalledTimes(1);
    expect(state.enqueueIndexJobs).toHaveBeenCalledTimes(1);

    const replayRes = await agent
      .post("/api/emails/schedule")
      .set("Idempotency-Key", "header-idem-1234")
      .send({
        subject: "Spring Demo",
        body: "Hello from ReachInbox",
        recipients: ["lead1@example.com", "lead2@example.com"],
        startTime: "2027-06-01T12:00:00.000Z",
        delayBetweenEmails: 2000,
        hourlyLimit: 100,
        senderId,
      });
    expect(replayRes.status).toBe(200);
    expect(replayRes.body.replayed).toBe(true);
    expect(replayRes.body.campaign.id).toBe(scheduleRes.body.campaign.id);

    const scheduledList = await agent.get("/api/emails/scheduled");
    expect(scheduledList.status).toBe(200);
    expect(scheduledList.body.total).toBe(2);

    const searchRes = await agent.get("/api/emails/search?scope=scheduled&q=lead1");
    expect(searchRes.status).toBe(200);
    expect(state.searchEmailDocuments).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: login.body.user.id,
        query: "lead1",
        statuses: ["SCHEDULED", "PROCESSING"],
      }),
    );

    const otherToken = signSession({ sub: "other-user", email: "other@example.com", name: "Other" });
    const crossUserCampaign = await request(app)
      .get(`/api/campaigns/${scheduleRes.body.campaign.id}`)
      .set("Cookie", `${SESSION_COOKIE}=${otherToken}`);
    expect(crossUserCampaign.status).toBe(404);

    // Deleting a sender with pending scheduled emails is rejected (409); unused sender deletes cleanly (200).
    const deleteInUse = await agent.delete(`/api/senders/${senderId}`);
    expect(deleteInUse.status).toBe(409);

    const extraSender = await agent.post("/api/senders").send({ email: "extra@example.com", name: "Extra" });
    expect(extraSender.status).toBe(201);
    const deleteUnused = await agent.delete(`/api/senders/${extraSender.body.sender.id}`);
    expect(deleteUnused.status).toBe(200);

    // If a user ends up with zero senders, GET /api/senders restores their logged-in email as default sender.
    state.senders.clear();
    const restoredSenders = await agent.get("/api/senders");
    expect(restoredSenders.status).toBe(200);
    expect(restoredSenders.body.data).toHaveLength(1);
    expect(restoredSenders.body.data[0].email).toBe("ada@example.com");

    // Delete scheduled email and verify cross-user delete is blocked.
    const emailId = scheduledList.body.data[0].id as string;
    const crossDelete = await request(app)
      .delete(`/api/emails/${emailId}`)
      .set("Cookie", `${SESSION_COOKIE}=${otherToken}`);
    expect(crossDelete.status).toBe(404);

    const ownDelete = await agent.delete(`/api/emails/${emailId}`);
    expect(ownDelete.status).toBe(200);
  });

  it("redirects unauthenticated Slack callback to login instead of returning raw 401", async () => {
    const app = createApp();
    const res = await request(app).get("/api/integrations/slack/callback?code=123&state=abc");
    expect(res.status).toBe(302);
    expect(res.headers.location).toBe("http://localhost:3000/?auth_error=required");
  });

  it("protects /admin/queues with HTTP Basic auth and disables it when admin env is empty", async () => {
    const app = createApp();
    const unauth = await request(app).get("/admin/queues");
    expect(unauth.status).toBe(401);

    const badAuth = await request(app)
      .get("/admin/queues")
      .auth("admin", "wrong-password");
    expect(badAuth.status).toBe(401);

    const goodAuth = await request(app)
      .get("/admin/queues")
      .auth("admin", "test-admin-password");
    expect(goodAuth.status).toBe(200);

    process.env.ADMIN_USER = "";
    process.env.ADMIN_PASSWORD = "";
    resetEnvCache();
    const disabledApp = createApp();
    const disabled = await request(disabledApp).get("/admin/queues");
    expect(disabled.status).toBe(404);
  });
});

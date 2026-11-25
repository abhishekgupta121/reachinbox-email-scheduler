import type { Prisma, PrismaClient } from "@prisma/client";
import { getEnv } from "../config/env";
import type { RedisLike } from "../config/redis";
import { AppError } from "../lib/errors";
import { logger } from "../config/logger";
import { enqueueEmailJobs, enqueueIndexJobs, type EnqueueEmailInput } from "../queues/queues";
import { bullJobIdForEmail, emailIdempotencyKey, partitionRecipients } from "../utils/email";
import type { EmailAttachmentInput } from "./mailer.service";
import { planScheduleSlots } from "./schedulePlanner";

type PrismaLike = Pick<
  PrismaClient,
  "emailCampaign" | "emailSender" | "scheduledEmail" | "$transaction"
>;

export type ScheduleInput = {
  subject: string;
  body: string;
  recipients: string[];
  startTime: Date;
  delayBetweenEmails: number;
  hourlyLimit: number;
  senderId: string;
  idempotencyKey?: string;
  attachments?: EmailAttachmentInput[];
};

export type ScheduleSummary = {
  campaign: {
    id: string;
    subject: string;
    body: string;
    startTime: string;
    delayBetweenEmails: number;
    hourlyLimit: number;
    totalEmails: number;
    status: string;
    createdAt: string;
  };
  scheduled: number;
  duplicates: number;
  invalid: string[];
  jobsEnqueued: number;
  replayed: boolean;
};

const campaignSelect = {
  id: true,
  subject: true,
  body: true,
  startTime: true,
  delayBetweenEmails: true,
  hourlyLimit: true,
  totalEmails: true,
  status: true,
  createdAt: true,
} satisfies Prisma.EmailCampaignSelect;

function toSummary(
  campaign: {
    id: string;
    subject: string;
    body: string;
    startTime: Date;
    delayBetweenEmails: number;
    hourlyLimit: number;
    totalEmails: number;
    status: string;
    createdAt: Date;
  },
  extra: { duplicates: number; invalid: string[]; jobsEnqueued: number; replayed: boolean },
): ScheduleSummary {
  return {
    campaign: {
      ...campaign,
      startTime: campaign.startTime.toISOString(),
      createdAt: campaign.createdAt.toISOString(),
    },
    scheduled: campaign.totalEmails,
    duplicates: extra.duplicates,
    invalid: extra.invalid,
    jobsEnqueued: extra.jobsEnqueued,
    replayed: extra.replayed,
  };
}

export async function scheduleCampaign(
  deps: { prisma: PrismaLike; redis: RedisLike },
  userId: string,
  input: ScheduleInput,
): Promise<ScheduleSummary> {
  const env = getEnv();
  const requestKey = input.idempotencyKey?.trim();

  if (requestKey) {
    const existingId = await deps.redis.get(campaignCacheKey(userId, requestKey));
    if (existingId) {
      return resumeExistingCampaign(deps, userId, existingId);
    }
  }

  const sender = await deps.prisma.emailSender.findFirst({
    where: { id: input.senderId, userId },
  });
  if (!sender) {
    throw new AppError("SENDER_NOT_FOUND", 404, "Sender was not found");
  }

  const partitioned = partitionRecipients(input.recipients);
  if (partitioned.invalid.length > 0) {
    throw new AppError(
      "INVALID_RECIPIENTS",
      400,
      "One or more recipient addresses are invalid",
      partitioned.invalid.slice(0, 50),
    );
  }
  if (partitioned.valid.length === 0) {
    throw new AppError("NO_RECIPIENTS", 400, "At least one recipient email is required");
  }
  if (partitioned.valid.length > env.MAX_RECIPIENTS_PER_CAMPAIGN) {
    throw new AppError(
      "TOO_MANY_RECIPIENTS",
      400,
      `A single schedule request can include at most ${env.MAX_RECIPIENTS_PER_CAMPAIGN} recipients`,
    );
  }

  const delayMs = Math.max(
    input.delayBetweenEmails,
    sender.minimumDelay,
    env.MIN_DELAY_BETWEEN_EMAILS_MS,
  );
  const hourlyLimit = Math.min(
    input.hourlyLimit,
    sender.hourlyLimit,
    env.MAX_EMAILS_PER_HOUR_PER_SENDER,
  );
  const slots = planScheduleSlots({
    count: partitioned.valid.length,
    startTime: input.startTime,
    delayMs,
    hourlyLimit,
  });

  const campaignKey = requestKey ?? `campaign-${Date.now()}-${partitioned.valid.length}`;

  try {
    const created = await deps.prisma.$transaction(async (tx) => {
      const campaign = await tx.emailCampaign.create({
        data: {
          userId,
          subject: input.subject,
          body: input.body,
          startTime: input.startTime,
          delayBetweenEmails: delayMs,
          hourlyLimit,
          totalEmails: partitioned.valid.length,
          status: "SCHEDULED",
          idempotencyKey: requestKey ?? null,
          ...(input.attachments && input.attachments.length > 0
            ? { attachments: input.attachments as unknown as Prisma.InputJsonValue }
            : {}),
        },
        select: campaignSelect,
      });

      const rows = partitioned.valid.map((recipient, index) => {
        const idempotencyKey = emailIdempotencyKey({
          userId,
          campaignKey: requestKey ?? campaign.id,
          recipient,
        });
        return {
          userId,
          campaignId: campaign.id,
          senderId: sender.id,
          recipient,
          subject: input.subject,
          body: input.body,
          sequence: index,
          scheduledAt: slots[index] ?? input.startTime,
          status: "SCHEDULED" as const,
          idempotencyKey,
          bullmqJobId: bullJobIdForEmail(idempotencyKey),
        };
      });

      const inserted = [];
      for (let offset = 0; offset < rows.length; offset += 500) {
        const slice = rows.slice(offset, offset + 500);
        const batch = await tx.scheduledEmail.createManyAndReturn({ data: slice });
        inserted.push(...batch);
      }

      return { campaign, emails: inserted };
    });

    if (requestKey) {
      await deps.redis.set(campaignCacheKey(userId, requestKey), created.campaign.id, "EX", 60 * 60 * 24);
    }

    const jobsEnqueued = await enqueueMissing(created.emails);
    await safeEnqueueIndex(created.emails.map((email) => email.id));
    return toSummary(created.campaign, {
      duplicates: partitioned.duplicates.length,
      invalid: [],
      jobsEnqueued,
      replayed: false,
    });
  } catch (error) {
    if (isUniqueConflict(error) && requestKey) {
      const existing = await deps.prisma.emailCampaign.findFirst({
        where: { userId, idempotencyKey: requestKey },
        select: { id: true },
      });
      if (existing) return resumeExistingCampaign(deps, userId, existing.id);
    }
    throw error;
  }
}

async function resumeExistingCampaign(
  deps: { prisma: PrismaLike },
  userId: string,
  campaignId: string,
): Promise<ScheduleSummary> {
  const campaign = await deps.prisma.emailCampaign.findFirst({
    where: { id: campaignId, userId },
    select: campaignSelect,
  });
  if (!campaign) {
    throw new AppError("CAMPAIGN_NOT_FOUND", 404, "Campaign was not found");
  }
  const emails = await deps.prisma.scheduledEmail.findMany({
    where: { campaignId, userId, status: "SCHEDULED" },
  });
  const jobsEnqueued = await enqueueMissing(emails);
  return toSummary(campaign, {
    duplicates: 0,
    invalid: [],
    jobsEnqueued,
    replayed: true,
  });
}

async function enqueueMissing(
  emails: Array<{
    id: string;
    campaignId: string;
    userId: string;
    senderId: string;
    idempotencyKey: string;
    scheduledAt: Date;
    sequence: number;
    status: string;
  }>,
): Promise<number> {
  const now = Date.now();
  const jobs: EnqueueEmailInput[] = emails
    .filter((email) => email.status === "SCHEDULED")
    .map((email) => ({
      emailId: email.id,
      campaignId: email.campaignId,
      userId: email.userId,
      senderId: email.senderId,
      idempotencyKey: email.idempotencyKey,
      delayMs: Math.max(0, email.scheduledAt.getTime() - now),
      sequence: email.sequence,
    }));
  return enqueueEmailJobs(jobs);
}

async function safeEnqueueIndex(emailIds: string[]): Promise<void> {
  if (emailIds.length === 0) return;
  try {
    await enqueueIndexJobs(emailIds);
  } catch (error) {
    logger.warn({ err: error, count: emailIds.length }, "Initial index enqueue failed; reconciliation will retry");
  }
}

function campaignCacheKey(userId: string, key: string) {
  return `schedule-idem:${userId}:${key}`;
}

function isUniqueConflict(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: string }).code === "P2002"
  );
}

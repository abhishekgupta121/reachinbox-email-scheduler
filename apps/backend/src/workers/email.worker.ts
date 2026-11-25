import { DelayedError, UnrecoverableError, Worker, type Job } from "bullmq";
import { getEnv } from "../config/env";
import { logger } from "../config/logger";
import { asRedisLike, createRedisConnection, getRedis } from "../config/redis";
import { prisma } from "../lib/prisma";
import { EMAIL_QUEUE_NAME, enqueueIndexJob, type EmailJobData } from "../queues/queues";
import { releaseHourlySlot, releaseSendWindow, reserveHourlySlot, reserveSendWindow } from "../queues/rateLimiter";
import { classifySmtpError, sendEmail, type EmailAttachmentInput } from "../services/mailer.service";
import { notifyRateLimitOnce } from "../services/slack.service";
import { HOUR_MS, nextUtcHour } from "../utils/time";

/**
 * Sends one scheduled email.
 *
 * The BullMQ payload only identifies the row. Recipient, subject, and body are
 * loaded from PostgreSQL. Status transitions are conditional updates so a retry
 * cannot send a message that is already SENT.
 *
 * Rate limits are Redis Lua scripts shared by every worker. When the hourly
 * quota is exhausted the job is moved back to delayed (DelayedError) instead of
 * being failed or dropped. DelayedError does not consume a send attempt.
 */
export async function processEmailJob(job: Job<EmailJobData>, token?: string): Promise<void> {
  const env = getEnv();
  const email = await prisma.scheduledEmail.findUnique({
    where: { id: job.data.emailId },
    include: { sender: true, campaign: { select: { attachments: true } } },
  });

  if (!email) {
    logger.warn({ emailId: job.data.emailId, jobId: job.id }, "Email row missing; dropping job");
    return;
  }

  if (email.userId !== job.data.userId || email.senderId !== job.data.senderId) {
    logger.error({ emailId: email.id }, "Job payload does not match the database row");
    throw new UnrecoverableError("Job payload does not match the email record");
  }

  if (email.status === "SENT" || email.messageId) {
    return;
  }

  if (email.status === "FAILED") {
    return;
  }

  if (
    email.status === "PROCESSING" &&
    email.lockedAt &&
    Date.now() - email.lockedAt.getTime() < env.PROCESSING_LOCK_MS
  ) {
    const resumeAt = email.lockedAt.getTime() + env.PROCESSING_LOCK_MS;
    await delayJob(job, token, resumeAt, "Send lock is still active");
    return;
  }

  const minDelay = Math.max(email.sender.minimumDelay, env.MIN_DELAY_BETWEEN_EMAILS_MS);
  const waitMs = await reserveSendWindow(asRedisLike(getRedis()), email.senderId, minDelay);
  if (waitMs > 0) {
    await markScheduled(email.id);
    await delayJob(job, token, Date.now() + waitMs, "Minimum delay between sends");
    return;
  }

  const limit = Math.min(email.sender.hourlyLimit, env.MAX_EMAILS_PER_HOUR_PER_SENDER);
  const reservation = await reserveHourlySlot(asRedisLike(getRedis()), email.senderId, limit);
  if (!reservation.allowed) {
    await releaseSendWindow(asRedisLike(getRedis()), email.senderId);
    const slotIndex = email.sequence % Math.max(limit, 1);
    const maxOffset = Math.max(0, HOUR_MS - Math.max(minDelay, 1000));
    const offsetMs = Math.min(slotIndex * minDelay, maxOffset);
    const when = nextUtcHour(Date.now()) + offsetMs;
    await markScheduled(email.id, new Date(when));
    await notifyRateLimitOnce(
      { prisma, redis: asRedisLike(getRedis()) },
      {
        userId: email.userId,
        senderId: email.senderId,
        senderEmail: email.sender.email,
        senderName: email.sender.name,
        hourlyLimit: limit,
        minimumDelayMs: minDelay,
        windowStart: new Date(reservation.windowStart),
      },
    );
    logger.info(
      { emailId: email.id, senderId: email.senderId, resumeAt: new Date(when).toISOString(), limit },
      "Hourly sender limit reached; email rescheduled",
    );
    await delayJob(job, token, when, "Hourly sender limit reached");
    return;
  }

  const staleBefore = new Date(Date.now() - env.PROCESSING_LOCK_MS);
  const claimed = await prisma.scheduledEmail.updateMany({
    where: {
      id: email.id,
      messageId: null,
      OR: [
        { status: "SCHEDULED" },
        { status: "PROCESSING", lockedAt: null },
        { status: "PROCESSING", lockedAt: { lt: staleBefore } },
      ],
    },
    data: {
      status: "PROCESSING",
      lockedAt: new Date(),
      attempts: { increment: 1 },
    },
  });

  if (claimed.count === 0) {
    await releaseHourlySlot(asRedisLike(getRedis()), reservation.key);
    await releaseSendWindow(asRedisLike(getRedis()), email.senderId);
    return;
  }

  try {
    const attachments = Array.isArray(email.campaign?.attachments)
      ? (email.campaign.attachments as unknown as EmailAttachmentInput[])
      : undefined;
    const result = await sendEmail({
      sender: email.sender,
      to: email.recipient,
      subject: email.subject,
      body: email.body,
      attachments,
    });

    await prisma.scheduledEmail.update({
      where: { id: email.id },
      data: {
        status: "SENT",
        sentAt: new Date(),
        messageId: result.messageId,
        previewUrl: result.previewUrl,
        errorMessage: null,
        lockedAt: null,
        indexedAt: null,
      },
    });
    await safeIndex(email.id);
    await safeRefreshCampaign(email.campaignId);
  } catch (error) {
    const classified = classifySmtpError(error);
    const maxAttempts = job.opts.attempts ?? 5;
    const isFinal = classified.permanent || job.attemptsMade + 1 >= maxAttempts;

    if (!classified.permanent) {
      await releaseHourlySlot(asRedisLike(getRedis()), reservation.key);
    }

    if (isFinal) {
      await prisma.scheduledEmail.update({
        where: { id: email.id },
        data: {
          status: "FAILED",
          errorMessage: classified.message,
          lockedAt: null,
          indexedAt: null,
        },
      });
      await safeIndex(email.id);
      await safeRefreshCampaign(email.campaignId);
      throw new UnrecoverableError(classified.message);
    }

    await markScheduled(email.id);
    await prisma.scheduledEmail.update({
      where: { id: email.id },
      data: { errorMessage: classified.message },
    });
    throw error;
  }
}

async function delayJob(job: Job, token: string | undefined, timestamp: number, reason: string) {
  if (!token) {
    throw new Error(`${reason}, and the worker lock token was missing`);
  }
  await job.moveToDelayed(timestamp, token);
  throw new DelayedError(reason);
}

async function markScheduled(id: string, scheduledAt?: Date) {
  await prisma.scheduledEmail.updateMany({
    where: { id, status: { in: ["SCHEDULED", "PROCESSING"] } },
    data: {
      status: "SCHEDULED",
      lockedAt: null,
      ...(scheduledAt ? { scheduledAt } : {}),
    },
  });
}

async function safeIndex(emailId: string) {
  try {
    await enqueueIndexJob(emailId);
  } catch (error) {
    logger.error({ err: error, emailId }, "Indexing enqueue failed; reconciliation will retry");
  }
}

async function safeRefreshCampaign(campaignId: string) {
  try {
    const grouped = await prisma.scheduledEmail.groupBy({
      by: ["status"],
      where: { campaignId },
      _count: { _all: true },
    });
    const counts = new Map(grouped.map((row) => [row.status, row._count._all]));
    const pending = (counts.get("SCHEDULED") ?? 0) + (counts.get("PROCESSING") ?? 0);
    const sent = counts.get("SENT") ?? 0;
    const failed = counts.get("FAILED") ?? 0;
    const status =
      pending > 0 ? (sent + failed > 0 || (counts.get("PROCESSING") ?? 0) > 0 ? "IN_PROGRESS" : "SCHEDULED") : sent === 0 && failed > 0 ? "FAILED" : "COMPLETED";
    await prisma.emailCampaign.update({ where: { id: campaignId }, data: { status } });
  } catch (error) {
    logger.error({ err: error, campaignId }, "Campaign status refresh failed");
  }
}

export function startEmailWorker() {
  const env = getEnv();
  const worker = new Worker<EmailJobData>(EMAIL_QUEUE_NAME, processEmailJob, {
    connection: createRedisConnection("email-worker"),
    concurrency: env.WORKER_CONCURRENCY,
    lockDuration: 60_000,
    stalledInterval: 30_000,
    maxStalledCount: 2,
  });

  worker.on("failed", (job, error) => {
    if (error?.name === "DelayedError") return;
    logger.error({ err: error, jobId: job?.id, emailId: job?.data.emailId }, "Email job failed");
  });
  worker.on("error", (error) => {
    logger.error({ err: error }, "Email worker error");
  });

  logger.info({ concurrency: env.WORKER_CONCURRENCY }, "Email worker started");
  return worker;
}

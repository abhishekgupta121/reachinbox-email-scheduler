import type { ScheduledEmail } from "@prisma/client";
import { logger } from "../config/logger";
import { getEnv } from "../config/env";
import { prisma } from "../lib/prisma";
import { enqueueEmailJobs, enqueueIndexJob, getEmailQueue } from "../queues/queues";
import { reconcileAction, type QueueJobState } from "./reconcileDecision";

/**
 * Repair rows whose BullMQ jobs disappeared or whose PROCESSING lock was abandoned.
 * Jobs that are still waiting, delayed, or active are left alone. SENT and FAILED
 * rows are never requeued, so a restart cannot send a completed email again.
 */
export async function reconcileEmails(reason: string) {
  const env = getEnv();
  const staleBefore = new Date(Date.now() - env.PROCESSING_LOCK_MS);
  let repaired = 0;

  const processing = await prisma.scheduledEmail.findMany({
    where: { status: "PROCESSING" },
    orderBy: { scheduledAt: "asc" },
    take: 500,
  });
  for (const email of processing) {
    repaired += await repairOne(email, staleBefore);
  }

  const scheduled = await prisma.scheduledEmail.findMany({
    where: { status: "SCHEDULED", messageId: null },
    orderBy: { scheduledAt: "asc" },
    take: 1000,
  });
  for (const email of scheduled) {
    repaired += await repairOne(email, staleBefore);
  }

  const unindexed = await prisma.scheduledEmail.findMany({
    where: { indexedAt: null },
    select: { id: true },
    orderBy: { updatedAt: "asc" },
    take: 500,
  });
  for (const row of unindexed) {
    try {
      await enqueueIndexJob(row.id);
    } catch (error) {
      logger.error({ err: error, emailId: row.id }, "Failed to enqueue index backfill");
    }
  }

  logger.info({ reason, repaired, indexBackfill: unindexed.length }, "Queue reconciliation finished");
  return { repaired, indexBackfill: unindexed.length };
}

async function repairOne(email: ScheduledEmail, staleBefore: Date): Promise<number> {
  if (email.messageId || email.status === "SENT" || email.status === "FAILED") return 0;
  const jobState = await readJobState(email.bullmqJobId);
  const lockStale = !email.lockedAt || email.lockedAt < staleBefore;
  const action = reconcileAction({
    status: email.status,
    jobState,
    lockStale,
  });
  if (action === "none") return 0;

  if (action === "reset-status" || action === "reset-and-requeue") {
    const updated = await prisma.scheduledEmail.updateMany({
      where: { id: email.id, status: "PROCESSING", messageId: null },
      data: { status: "SCHEDULED", lockedAt: null },
    });
    if (updated.count === 0 && action === "reset-status") return 0;
  }

  if (action === "requeue" || action === "reset-and-requeue") {
    if ((jobState === "completed" || jobState === "failed") && email.bullmqJobId) {
      const existing = await getEmailQueue().getJob(email.bullmqJobId);
      if (existing) await existing.remove();
    }
    const fresh = await prisma.scheduledEmail.findUnique({ where: { id: email.id } });
    if (!fresh || fresh.status !== "SCHEDULED" || fresh.messageId) return 0;
    await enqueueEmailJobs([
      {
        emailId: fresh.id,
        campaignId: fresh.campaignId,
        userId: fresh.userId,
        senderId: fresh.senderId,
        idempotencyKey: fresh.idempotencyKey,
        delayMs: Math.max(0, fresh.scheduledAt.getTime() - Date.now()),
        sequence: fresh.sequence,
      },
    ]);
  }

  return 1;
}

async function readJobState(jobId: string | null): Promise<QueueJobState> {
  if (!jobId) return "missing";
  const job = await getEmailQueue().getJob(jobId);
  if (!job) return "missing";
  const state = await job.getState();
  if (
    state === "waiting" ||
    state === "delayed" ||
    state === "active" ||
    state === "completed" ||
    state === "failed" ||
    state === "prioritized" ||
    state === "unknown"
  ) {
    return state;
  }
  return "unknown";
}

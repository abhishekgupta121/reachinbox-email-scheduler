import { Queue, type JobsOptions } from "bullmq";
import { createRedisConnection } from "../config/redis";
import { bullJobIdForEmail } from "../utils/email";

export const EMAIL_QUEUE_NAME = "emailQueue";
export const INDEX_QUEUE_NAME = "indexQueue";
export const MAINTENANCE_QUEUE_NAME = "maintenanceQueue";

export type EmailJobData = {
  emailId: string;
  campaignId: string;
  userId: string;
  senderId: string;
};

export type IndexJobData = {
  emailId: string;
};

export type MaintenanceJobData = {
  reason: "startup" | "interval";
};

let emailQueue: Queue<EmailJobData> | null = null;
let indexQueue: Queue<IndexJobData> | null = null;
let maintenanceQueue: Queue<MaintenanceJobData> | null = null;

export function getEmailQueue() {
  if (!emailQueue) {
    emailQueue = new Queue<EmailJobData>(EMAIL_QUEUE_NAME, {
      connection: createRedisConnection("email-queue"),
      defaultJobOptions: defaultEmailJobOptions(0),
    });
  }
  return emailQueue;
}

export function getIndexQueue() {
  if (!indexQueue) {
    indexQueue = new Queue<IndexJobData>(INDEX_QUEUE_NAME, {
      connection: createRedisConnection("index-queue"),
      defaultJobOptions: {
        attempts: 8,
        backoff: { type: "exponential", delay: 2000 },
        removeOnComplete: { count: 1000 },
        removeOnFail: { count: 1000 },
      },
    });
  }
  return indexQueue;
}

export function getMaintenanceQueue() {
  if (!maintenanceQueue) {
    maintenanceQueue = new Queue<MaintenanceJobData>(MAINTENANCE_QUEUE_NAME, {
      connection: createRedisConnection("maintenance-queue"),
    });
  }
  return maintenanceQueue;
}

export function defaultEmailJobOptions(priority: number): JobsOptions {
  return {
    attempts: 5,
    backoff: { type: "exponential", delay: 10_000 },
    priority,
    removeOnComplete: { count: 2000, age: 24 * 60 * 60 },
    removeOnFail: false,
  };
}

export type EnqueueEmailInput = {
  emailId: string;
  campaignId: string;
  userId: string;
  senderId: string;
  idempotencyKey: string;
  delayMs: number;
  sequence: number;
};

export async function enqueueEmailJobs(jobs: EnqueueEmailInput[]): Promise<number> {
  if (jobs.length === 0) return 0;
  const queue = getEmailQueue();
  const bulk = jobs.map((job) => ({
    name: "send-email",
    data: {
      emailId: job.emailId,
      campaignId: job.campaignId,
      userId: job.userId,
      senderId: job.senderId,
    },
    opts: {
      ...defaultEmailJobOptions(job.sequence),
      jobId: bullJobIdForEmail(job.idempotencyKey),
      delay: Math.max(0, job.delayMs),
    },
  }));

  try {
    await queue.addBulk(bulk);
    return bulk.length;
  } catch (error) {
    let created = 0;
    for (const job of bulk) {
      try {
        await queue.add(job.name, job.data, job.opts);
        created += 1;
      } catch (inner) {
        if (!isExistingJobError(inner)) throw inner;
      }
    }
    if (created === 0 && !isExistingJobError(error)) {
      // addBulk failed for a non-duplicate reason and individual adds also failed.
      throw error;
    }
    return created;
  }
}

export async function enqueueIndexJob(emailId: string): Promise<void> {
  const queue = getIndexQueue();
  const jobId = `index-${emailId}`;
  try {
    await queue.add("index-email", { emailId }, { jobId });
  } catch (error) {
    if (!isExistingJobError(error)) throw error;
  }
}

export async function enqueueIndexJobs(emailIds: string[]): Promise<void> {
  if (emailIds.length === 0) return;
  const queue = getIndexQueue();
  const bulk = emailIds.map((emailId) => ({
    name: "index-email",
    data: { emailId },
    opts: { jobId: `index-${emailId}` },
  }));
  try {
    await queue.addBulk(bulk);
  } catch {
    for (const emailId of emailIds) {
      await enqueueIndexJob(emailId).catch(() => undefined);
    }
  }
}

export function isExistingJobError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /already exists|Job is already/i.test(message);
}

export async function closeQueues() {
  await Promise.all([emailQueue?.close(), indexQueue?.close(), maintenanceQueue?.close()]);
  emailQueue = null;
  indexQueue = null;
  maintenanceQueue = null;
}

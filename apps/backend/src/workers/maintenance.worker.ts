import { Worker } from "bullmq";
import { logger } from "../config/logger";
import { createRedisConnection } from "../config/redis";
import { getMaintenanceQueue, MAINTENANCE_QUEUE_NAME, type MaintenanceJobData } from "../queues/queues";
import { reconcileEmails } from "../services/recovery.service";

export function startMaintenanceWorker() {
  const worker = new Worker<MaintenanceJobData>(
    MAINTENANCE_QUEUE_NAME,
    async (job) => {
      await reconcileEmails(job.data.reason);
    },
    { connection: createRedisConnection("maintenance-worker"), concurrency: 1 },
  );
  worker.on("failed", (job, error) => {
    logger.error({ err: error, jobId: job?.id }, "Maintenance job failed");
  });
  return worker;
}

export async function ensureMaintenanceSchedule() {
  const queue = getMaintenanceQueue();
  await queue.upsertJobScheduler(
    "reconcile-scan",
    { every: 120_000 },
    { name: "reconcile", data: { reason: "interval" } },
  );
}

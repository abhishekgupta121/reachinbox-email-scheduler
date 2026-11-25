import { getEnv } from "./config/env";
import { logger } from "./config/logger";
import { closeRedis } from "./config/redis";
import { ensureEmailIndex } from "./integrations/elasticsearch";
import { disconnectPrisma } from "./lib/prisma";
import { closeQueues } from "./queues/queues";
import { reconcileEmails } from "./services/recovery.service";
import { startEmailWorker } from "./workers/email.worker";
import { startIndexWorker } from "./workers/index.worker";
import { ensureMaintenanceSchedule, startMaintenanceWorker } from "./workers/maintenance.worker";

async function main() {
  const env = getEnv();
  logger.info(
    {
      concurrency: env.WORKER_CONCURRENCY,
      minDelayMs: env.MIN_DELAY_BETWEEN_EMAILS_MS,
      hourlyLimit: env.MAX_EMAILS_PER_HOUR_PER_SENDER,
    },
    "Starting workers",
  );

  try {
    await ensureEmailIndex();
  } catch (error) {
    logger.warn({ err: error }, "Elasticsearch is not ready. Index jobs will retry.");
  }

  const emailWorker = startEmailWorker();
  const indexWorker = startIndexWorker();
  const maintenanceWorker = startMaintenanceWorker();
  await ensureMaintenanceSchedule();
  await reconcileEmails("startup");

  let closing = false;
  const shutdown = async (signal: string) => {
    if (closing) return;
    closing = true;
    logger.info({ signal }, "Workers shutting down");
    await Promise.allSettled([emailWorker.close(), indexWorker.close(), maintenanceWorker.close()]);
    await closeQueues().catch(() => undefined);
    await closeRedis().catch(() => undefined);
    await disconnectPrisma().catch(() => undefined);
    process.exit(0);
  };
  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
}

main().catch((error) => {
  logger.error({ err: error }, "Workers failed to start");
  process.exit(1);
});

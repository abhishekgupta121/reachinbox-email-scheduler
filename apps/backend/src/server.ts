import { createApp } from "./app";
import { getEnv } from "./config/env";
import { logger } from "./config/logger";
import { closeRedis } from "./config/redis";
import { ensureEmailIndex } from "./integrations/elasticsearch";
import { disconnectPrisma } from "./lib/prisma";
import { closeQueues } from "./queues/queues";

async function main() {
  const env = getEnv();
  const app = createApp();
  try {
    await ensureEmailIndex();
  } catch (error) {
    logger.warn({ err: error }, "Elasticsearch is not ready. Search will fail until it is available.");
  }

  const server = app.listen(env.PORT, () => {
    logger.info(
      {
        port: env.PORT,
        google: env.googleEnabled,
        slack: env.slackEnabled,
        devAuth: env.devAuthEnabled,
        queueDashboard: env.adminEnabled,
      },
      "API listening",
    );
  });

  const shutdown = async (signal: string) => {
    logger.info({ signal }, "API shutting down");
    server.close(async () => {
      await closeQueues().catch(() => undefined);
      await closeRedis().catch(() => undefined);
      await disconnectPrisma().catch(() => undefined);
      process.exit(0);
    });
  };
  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
}

main().catch((error) => {
  logger.error({ err: error }, "API failed to start");
  process.exit(1);
});

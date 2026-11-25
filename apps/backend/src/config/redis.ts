import Redis from "ioredis";
import { getEnv } from "./env";
import { logger } from "./logger";

export type RedisLike = {
  get(key: string): Promise<string | null>;
  set(
    key: string,
    value: string,
    arg3?: string | number,
    arg4?: string | number,
    arg5?: string | number,
  ): Promise<unknown>;
  del(...keys: string[]): Promise<number>;
  eval(script: string, numKeys: number, ...args: Array<string | number | Buffer>): Promise<unknown>;
  ping?(): Promise<string>;
  quit?(): Promise<unknown>;
};

export function asRedisLike(client: Redis): RedisLike {
  return client as unknown as RedisLike;
}

let shared: Redis | null = null;

export function createRedisConnection(name: string): Redis {
  const env = getEnv();
  const baseOptions = {
    maxRetriesPerRequest: null,
    enableReadyCheck: true,
    connectionName: name,
  };
  const client = env.REDIS_URL
    ? new Redis(env.REDIS_URL, {
        ...baseOptions,
        ...(env.REDIS_URL.startsWith("rediss://") ? { tls: {} } : {}),
      })
    : new Redis({
        ...baseOptions,
        host: env.REDIS_HOST,
        port: env.REDIS_PORT,
        password: env.REDIS_PASSWORD || undefined,
      });
  client.on("error", (error) => {
    logger.error({ err: error, connection: name }, "Redis connection error");
  });
  return client;
}

export function getRedis(): Redis {
  if (!shared) shared = createRedisConnection("shared");
  return shared;
}

export async function closeRedis() {
  if (shared) {
    await shared.quit();
    shared = null;
  }
}

import { describe, expect, it } from "vitest";
import Redis from "ioredis";
import { asRedisLike, type RedisLike } from "../src/config/redis";
import {
  HOURLY_RESERVE_LUA,
  releaseHourlySlot,
  releaseSendWindow,
  reserveHourlySlot,
  reserveSendWindow,
} from "../src/queues/rateLimiter";

class MemoryRedis implements RedisLike {
  private values = new Map<string, string>();

  async get(key: string) {
    return this.values.get(key) ?? null;
  }

  async set(key: string, value: string, ...args: Array<string | number>) {
    if (args.includes("NX") && this.values.has(key)) return null;
    this.values.set(key, value);
    return "OK";
  }

  async del(...keys: string[]) {
    for (const key of keys) this.values.delete(key);
    return keys.length;
  }

  async eval(script: string, _numKeys: number, ...args: Array<string | number>) {
    const key = String(args[0]);
    const argv = args.slice(1);
    if (script === HOURLY_RESERVE_LUA) {
      const limit = Number(argv[0]);
      const current = Number(this.values.get(key) ?? "0");
      if (current >= limit) return [0, current];
      const nextCount = current + 1;
      this.values.set(key, String(nextCount));
      if (nextCount > limit) {
        this.values.set(key, String(nextCount - 1));
        return [0, nextCount - 1];
      }
      return [1, nextCount];
    }
    if (script.includes("DECR")) {
      const current = Number(this.values.get(key) ?? "0");
      if (current <= 0) return 0;
      const nextCount = current - 1;
      this.values.set(key, String(nextCount));
      return nextCount;
    }
    const nowMs = Number(argv[0]);
    const minDelay = Number(argv[1]);
    const last = this.values.get(key);
    if (last && nowMs - Number(last) < minDelay) {
      return minDelay - (nowMs - Number(last));
    }
    this.values.set(key, String(nowMs));
    return 0;
  }
}

describe("hourly rate limiter", () => {
  it("allows only the configured number of reservations under concurrent callers", async () => {
    const redis = new MemoryRedis();
    const results = await Promise.all(
      Array.from({ length: 40 }, () => reserveHourlySlot(redis, "sender-1", 10, Date.parse("2026-11-24T10:05:00Z"))),
    );
    expect(results.filter((result) => result.allowed)).toHaveLength(10);
    expect(results.filter((result) => !result.allowed)).toHaveLength(30);
    expect(new Set(results.map((result) => result.key)).size).toBe(1);
  });

  it("releases a reservation so a retry can use the same hour window", async () => {
    const redis = new MemoryRedis();
    const now = Date.parse("2026-11-24T10:05:00Z");
    const first = await reserveHourlySlot(redis, "sender-2", 1, now);
    expect(first.allowed).toBe(true);
    const blocked = await reserveHourlySlot(redis, "sender-2", 1, now);
    expect(blocked.allowed).toBe(false);
    await releaseHourlySlot(redis, first.key);
    const retried = await reserveHourlySlot(redis, "sender-2", 1, now);
    expect(retried.allowed).toBe(true);
  });

  it("isolates quotas by sender and UTC hour", async () => {
    const redis = new MemoryRedis();
    const hour = Date.parse("2026-11-24T10:05:00Z");
    const next = Date.parse("2026-11-24T11:05:00Z");
    expect((await reserveHourlySlot(redis, "a", 1, hour)).allowed).toBe(true);
    expect((await reserveHourlySlot(redis, "b", 1, hour)).allowed).toBe(true);
    expect((await reserveHourlySlot(redis, "a", 1, next)).allowed).toBe(true);
    expect((await reserveHourlySlot(redis, "a", 1, hour)).allowed).toBe(false);
  });
});

describe("minimum send delay", () => {
  it("rejects a second send inside the delay window and allows it afterwards", async () => {
    const redis = new MemoryRedis();
    const start = 1_000_000;
    expect(await reserveSendWindow(redis, "sender-3", 2000, start)).toBe(0);
    expect(await reserveSendWindow(redis, "sender-3", 2000, start + 500)).toBe(1500);
    await releaseSendWindow(redis, "sender-3");
    expect(await reserveSendWindow(redis, "sender-3", 2000, start + 500)).toBe(0);
  });
});

describe("redis lua integration", () => {
  it("enforces the hourly cap inside Redis when Redis is running", async () => {
    const redis = new Redis({
      host: "127.0.0.1",
      port: 6379,
      maxRetriesPerRequest: 1,
      connectTimeout: 400,
      lazyConnect: true,
    });
    redis.on("error", () => undefined);
    try {
      await redis.connect();
      const pong = await redis.ping();
      if (pong !== "PONG") return;
    } catch {
      redis.disconnect();
      return;
    }

    const senderId = `it-${Date.now()}`;
    const now = Date.now();
    const results = await Promise.all(
      Array.from({ length: 15 }, () => reserveHourlySlot(asRedisLike(redis), senderId, 5, now)),
    );
    expect(results.filter((result) => result.allowed)).toHaveLength(5);
    await redis.del(results[0]!.key);
    await redis.quit();
  });
});

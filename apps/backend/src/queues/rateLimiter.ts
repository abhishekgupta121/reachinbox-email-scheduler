import type { RedisLike } from "../config/redis";
import { secondsUntilHourEnds, utcHourStart } from "../utils/time";

/**
 * Atomic hourly reservation.
 *
 * Returns [allowed, count]. The counter lives at a key that includes the sender
 * and the UTC hour, so every worker and API instance shares one quota.
 *
 * Reservation semantics (also documented in the README):
 * - The slot is reserved only when a worker is about to attempt SMTP.
 * - Retryable SMTP failures release the slot so a retry does not consume two sends.
 * - A crash after INCR and before release leaks the slot for that hour. That is
 *   intentional: the sender can go slightly under the limit, never over it.
 * - Permanent failures keep the slot because an attempt was made.
 */
export const HOURLY_RESERVE_LUA = `
local current = redis.call('GET', KEYS[1])
if not current then
  current = 0
else
  current = tonumber(current)
end
local limit = tonumber(ARGV[1])
if current >= limit then
  return {0, current}
end
local nextCount = redis.call('INCR', KEYS[1])
if nextCount == 1 then
  redis.call('EXPIRE', KEYS[1], tonumber(ARGV[2]))
end
if nextCount > limit then
  redis.call('DECR', KEYS[1])
  return {0, nextCount - 1}
end
return {1, nextCount}
`;

export const HOURLY_RELEASE_LUA = `
local current = redis.call('GET', KEYS[1])
if not current then
  return 0
end
if tonumber(current) <= 0 then
  return 0
end
return redis.call('DECR', KEYS[1])
`;

/**
 * Per-sender minimum gap between send attempts.
 * Returns 0 when this worker won the slot, otherwise the remaining wait in ms.
 * The key is shared across processes, so the gap holds with multiple workers.
 */
export const MIN_DELAY_LUA = `
local nowMs = tonumber(ARGV[1])
local minDelay = tonumber(ARGV[2])
local ttlMs = tonumber(ARGV[3])
local last = redis.call('GET', KEYS[1])
if last then
  local elapsed = nowMs - tonumber(last)
  if elapsed < minDelay then
    return minDelay - elapsed
  end
end
redis.call('SET', KEYS[1], tostring(nowMs), 'PX', ttlMs)
return 0
`;

export function hourlyRateKey(senderId: string, now = Date.now()) {
  const windowStart = utcHourStart(now);
  return {
    key: `rate:sender:${senderId}:hour:${windowStart}`,
    windowStart,
  };
}

export function minDelayKey(senderId: string) {
  return `delay:sender:${senderId}`;
}

function asNumberPair(value: unknown): [number, number] {
  if (!Array.isArray(value) || value.length < 2) {
    throw new Error("Unexpected Redis rate-limit response");
  }
  return [Number(value[0]), Number(value[1])];
}

export async function reserveHourlySlot(
  redis: RedisLike,
  senderId: string,
  limit: number,
  now = Date.now(),
): Promise<{ allowed: boolean; count: number; key: string; windowStart: number }> {
  const { key, windowStart } = hourlyRateKey(senderId, now);
  const ttl = secondsUntilHourEnds(now) + 120;
  const raw = await redis.eval(HOURLY_RESERVE_LUA, 1, key, limit, ttl);
  const [allowed, count] = asNumberPair(raw);
  return { allowed: allowed === 1, count, key, windowStart };
}

export async function releaseHourlySlot(redis: RedisLike, key: string): Promise<void> {
  await redis.eval(HOURLY_RELEASE_LUA, 1, key);
}

export async function reserveSendWindow(
  redis: RedisLike,
  senderId: string,
  minDelayMs: number,
  now = Date.now(),
): Promise<number> {
  if (minDelayMs <= 0) return 0;
  const raw = await redis.eval(
    MIN_DELAY_LUA,
    1,
    minDelayKey(senderId),
    now,
    minDelayMs,
    Math.max(minDelayMs * 2, 60_000),
  );
  return Number(raw);
}

export async function releaseSendWindow(redis: RedisLike, senderId: string): Promise<void> {
  await redis.del(minDelayKey(senderId));
}

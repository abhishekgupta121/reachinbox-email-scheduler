import type { PrismaClient } from "@prisma/client";
import { getEnv } from "../config/env";
import type { RedisLike } from "../config/redis";
import { logger } from "../config/logger";
import { decryptString, encryptString, parseEncryptionKey } from "../lib/crypto";
import { buildRateLimitMessage, postSlackNotification } from "../integrations/slack";

type Deps = {
  prisma: Pick<PrismaClient, "slackIntegration" | "rateLimitEvent">;
  redis: RedisLike;
};

/**
 * One Slack message per sender per UTC hour. Redis NX is the cross-worker lock.
 * A failed Slack call deletes the lock so a later delayed email can retry it.
 * Scheduling never throws if Slack is disconnected.
 */
export async function notifyRateLimitOnce(
  deps: Deps,
  input: {
    userId: string;
    senderId: string;
    senderEmail: string;
    senderName?: string | null;
    hourlyLimit: number;
    minimumDelayMs?: number;
    windowStart: Date;
  },
): Promise<{ notified: boolean; reason: string }> {
  const window = input.windowStart;
  try {
    await deps.prisma.rateLimitEvent.upsert({
      where: { senderId_windowStart: { senderId: input.senderId, windowStart: window } },
      update: {},
      create: {
        senderId: input.senderId,
        windowStart: window,
        limit: input.hourlyLimit,
        notificationSent: false,
      },
    });
  } catch (error) {
    logger.error({ err: error, senderId: input.senderId }, "Failed to record rate-limit event");
  }

  const lockKey = `slack-rate:${input.senderId}:${window.getTime()}`;
  const acquired = await deps.redis.set(lockKey, "1", "EX", 60 * 60 * 3, "NX");
  if (acquired !== "OK") {
    return { notified: false, reason: "already-notified" };
  }

  const integration = await deps.prisma.slackIntegration.findUnique({
    where: { userId: input.userId },
  });
  if (!integration) {
    return { notified: false, reason: "slack-disconnected" };
  }

  try {
    const env = getEnv();
    const key = parseEncryptionKey(env.TOKEN_ENCRYPTION_KEY);
    const accessToken = decryptString(integration.accessToken, key);
    const webhookUrl = integration.webhookUrl ? decryptString(integration.webhookUrl, key) : null;
    const text = buildRateLimitMessage({
      senderEmail: input.senderEmail,
      senderName: input.senderName,
      hourlyLimit: input.hourlyLimit,
      minimumDelayMs: input.minimumDelayMs,
      windowStart: window,
    });
    const ok = await postSlackNotification({
      accessToken,
      webhookUrl,
      channel: integration.channelId || integration.channel,
      text,
    });
    if (!ok) {
      await deps.redis.del(lockKey);
      logger.warn({ senderId: input.senderId }, "Slack rate-limit notification was not accepted");
      return { notified: false, reason: "slack-rejected" };
    }
    await deps.prisma.rateLimitEvent.update({
      where: { senderId_windowStart: { senderId: input.senderId, windowStart: window } },
      data: { notificationSent: true },
    });
    return { notified: true, reason: "sent" };
  } catch (error) {
    await deps.redis.del(lockKey);
    logger.error({ err: error, senderId: input.senderId }, "Slack notification failed");
    return { notified: false, reason: "slack-error" };
  }
}

export function encryptToken(value: string): string {
  const env = getEnv();
  return encryptString(value, parseEncryptionKey(env.TOKEN_ENCRYPTION_KEY));
}

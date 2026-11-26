import { describe, expect, it, vi } from "vitest";
import { getEnv } from "../src/config/env";
import { buildRateLimitMessage, postSlackNotification } from "../src/integrations/slack";
import { notifyRateLimitOnce } from "../src/services/slack.service";
import type { RedisLike } from "../src/config/redis";
import { encryptString, decryptString, parseEncryptionKey } from "../src/lib/crypto";
import { exchangeGoogleCode, statesMatch } from "../src/integrations/google";
import { classifySmtpError, sendViaBrevoApi } from "../src/services/mailer.service";
import { getElasticsearchAuth } from "../src/integrations/elasticsearch";

describe("Slack notifications", () => {
  it("builds the rate-limit message with sender, limit, and window", () => {
    const text = buildRateLimitMessage({
      senderEmail: "sender@example.com",
      senderName: "Abhishek Gupta",
      hourlyLimit: 200,
      minimumDelayMs: 2000,
      windowStart: new Date("2026-11-24T10:00:00.000Z"),
    });
    expect(text).toContain("Email Rate Limit Reached");
    expect(text).toContain("Sender: Abhishek Gupta <sender@example.com>");
    expect(text).toContain("Hourly Limit: 200 emails/hour");
    expect(text).toContain("Minimum Delay: 2000ms");
    expect(text).toContain("2026-11-24T10:00:00Z");
    expect(text).toContain("next available window");
  });

  it("posts to the webhook and reports Slack failures", async () => {
    const fetchImpl = vi.fn(async () => new Response("ok", { status: 200 }));
    await expect(
      postSlackNotification({
        accessToken: "xoxb-test",
        webhookUrl: "https://hooks.slack.com/services/T/B/X",
        text: "hello",
        fetchImpl: fetchImpl as unknown as typeof fetch,
      }),
    ).resolves.toBe(true);
    expect(fetchImpl).toHaveBeenCalledTimes(1);

    const failing = vi.fn(async () => new Response("nope", { status: 500 }));
    await expect(
      postSlackNotification({
        accessToken: "xoxb-test",
        webhookUrl: "https://hooks.slack.com/services/T/B/X",
        text: "hello",
        fetchImpl: failing as unknown as typeof fetch,
      }),
    ).resolves.toBe(false);
  });

  it("sends one notification for a window and does not crash when Slack is disconnected", async () => {
    const redis = memoryRedis();
    const events: Array<Record<string, unknown>> = [];
    const prisma = {
      rateLimitEvent: {
        upsert: vi.fn(async ({ create }: { create: Record<string, unknown> }) => {
          events.push(create);
          return create;
        }),
        update: vi.fn(async () => ({})),
      },
      slackIntegration: {
        findUnique: vi.fn(async () => null),
      },
    };

    const input = {
      userId: "user-1",
      senderId: "sender-1",
      senderEmail: "sender@example.com",
      hourlyLimit: 200,
      windowStart: new Date("2026-11-24T10:00:00.000Z"),
    };

    const first = await notifyRateLimitOnce({ prisma: prisma as never, redis }, input);
    const second = await notifyRateLimitOnce({ prisma: prisma as never, redis }, input);
    expect(first).toEqual({ notified: false, reason: "slack-disconnected" });
    expect(second).toEqual({ notified: false, reason: "already-notified" });
    expect(prisma.rateLimitEvent.upsert).toHaveBeenCalledTimes(2);
  });
});

describe("token encryption", () => {
  it("round-trips Slack tokens", () => {
    const key = parseEncryptionKey("0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef");
    const encrypted = encryptString("xoxb-secret-token", key);
    expect(encrypted).not.toContain("xoxb-secret-token");
    expect(decryptString(encrypted, key)).toBe("xoxb-secret-token");
  });
});

describe("Google OAuth helpers", () => {
  it("rejects mismatched OAuth state", () => {
    expect(statesMatch("abc", "abc")).toBe(true);
    expect(statesMatch("abc", "abd")).toBe(false);
    expect(statesMatch(undefined, "abc")).toBe(false);
  });

  it("exchanges a code and reads the verified profile", async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ access_token: "ya29.test" }), { status: 200 }),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            sub: "google-1",
            email: "ada@example.com",
            email_verified: true,
            name: "Ada",
            picture: "https://example.com/a.png",
          }),
          { status: 200 },
        ),
      );

    const profile = await exchangeGoogleCode({
      code: "code-1",
      clientId: "client",
      clientSecret: "secret",
      redirectUri: getEnv().googleCallbackUrl,
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    expect(profile).toMatchObject({
      sub: "google-1",
      email: "ada@example.com",
      emailVerified: true,
      name: "Ada",
    });
  });
});

describe("SMTP errors", () => {
  it("treats unknown recipients as permanent and network errors as retryable", () => {
    expect(classifySmtpError(Object.assign(new Error("nope"), { responseCode: 550 })).permanent).toBe(true);
    expect(classifySmtpError(new Error("connect ECONNREFUSED")).permanent).toBe(false);
    expect(classifySmtpError(new Error("550 User unknown")).permanent).toBe(true);
  });
});

describe("Brevo HTTP API transport", () => {
  it("sends over HTTPS v3 API with attachments and returns messageId", async () => {
    const fetchImpl = vi.fn(async () =>
      new Response(JSON.stringify({ messageId: "<brevo-msg-1@smtp-relay.mailin.fr>" }), {
        status: 201,
        headers: { "Content-Type": "application/json" },
      }),
    );

    const result = await sendViaBrevoApi(
      {
        sender: { name: "Abhishek", email: "user@gmail.com" },
        to: "recipient@example.com",
        subject: "Hello",
        body: "Line 1\nLine 2",
        attachments: [{ filename: "note.txt", contentType: "text/plain", contentBase64: "aGk=" }],
      },
      {
        apiKey: "xkeysib-test",
        fromEmail: "verified@example.com",
        fetchImpl: fetchImpl as unknown as typeof fetch,
      },
    );

    expect(result).toEqual({ messageId: "<brevo-msg-1@smtp-relay.mailin.fr>", previewUrl: null });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    const body = JSON.parse(String(init.body));
    expect(body.sender).toEqual({ name: "Abhishek", email: "verified@example.com" });
    expect(body.replyTo).toEqual({ name: "Abhishek", email: "user@gmail.com" });
    expect(body.attachment).toEqual([{ name: "note.txt", content: "aGk=" }]);
  });

  it("classifies 400 errors as permanent and 429/5xx as retryable", async () => {
    const badReq = vi.fn(async () =>
      new Response(JSON.stringify({ message: "Invalid recipient" }), { status: 400 }),
    );
    await expect(
      sendViaBrevoApi(
        {
          sender: { name: "Abhishek", email: "user@gmail.com" },
          to: "bad@example.com",
          subject: "Hi",
          body: "Test",
        },
        { apiKey: "xkeysib-test", fetchImpl: badReq as unknown as typeof fetch },
      ).catch((error) => classifySmtpError(error).permanent),
    ).resolves.toBe(true);

    const throttled = vi.fn(async () =>
      new Response(JSON.stringify({ message: "Too many requests" }), { status: 429 }),
    );
    await expect(
      sendViaBrevoApi(
        {
          sender: { name: "Abhishek", email: "user@gmail.com" },
          to: "ok@example.com",
          subject: "Hi",
          body: "Test",
        },
        { apiKey: "xkeysib-test", fetchImpl: throttled as unknown as typeof fetch },
      ).catch((error) => classifySmtpError(error).permanent),
    ).resolves.toBe(false);
  });
});

describe("Elasticsearch auth", () => {
  it("prefers API key auth and falls back to basic auth or undefined", () => {
    expect(
      getElasticsearchAuth({
        ELASTICSEARCH_API_KEY: "es-api-key-123",
        ELASTICSEARCH_USERNAME: "elastic",
        ELASTICSEARCH_PASSWORD: "secret",
      }),
    ).toEqual({ apiKey: "es-api-key-123" });
    expect(
      getElasticsearchAuth({
        ELASTICSEARCH_USERNAME: "elastic",
        ELASTICSEARCH_PASSWORD: "secret",
      }),
    ).toEqual({ username: "elastic", password: "secret" });
    expect(getElasticsearchAuth({})).toBeUndefined();
  });
});

function memoryRedis(): RedisLike {
  const values = new Map<string, string>();
  return {
    async get(key) {
      return values.get(key) ?? null;
    },
    async set(key, value, ...args) {
      if (args.includes("NX") && values.has(key)) return null;
      values.set(key, value);
      return "OK";
    },
    async del(...keys) {
      for (const key of keys) values.delete(key);
      return keys.length;
    },
    async eval() {
      return 0;
    },
  };
}

import path from "path";
import dotenv from "dotenv";
import { z } from "zod";

dotenv.config({ path: path.resolve(process.cwd(), ".env") });
dotenv.config({ path: path.resolve(process.cwd(), "../../.env") });

const schema = z
  .object({
    NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
    PORT: z.coerce.number().int().positive().default(4000),
    FRONTEND_URL: z.string().url().transform((value) => value.replace(/\/+$/, "")),
    BACKEND_URL: z.string().url().transform((value) => value.replace(/\/+$/, "")),
    DATABASE_URL: z.string().min(1),
    REDIS_URL: z.string().optional().default(""),
    REDIS_HOST: z.string().optional().default(""),
    REDIS_PORT: z.coerce.number().int().positive().default(6379),
    REDIS_PASSWORD: z.string().optional().default(""),
    ELASTICSEARCH_NODE: z.string().url(),
    ELASTICSEARCH_API_KEY: z.string().optional().default(""),
    ELASTICSEARCH_USERNAME: z.string().optional().default(""),
    ELASTICSEARCH_PASSWORD: z.string().optional().default(""),
    GOOGLE_CLIENT_ID: z.string().optional().default(""),
    GOOGLE_CLIENT_SECRET: z.string().optional().default(""),
    GOOGLE_CALLBACK_URL: z.string().optional().default(""),
    SESSION_SECRET: z.string().min(16),
    JWT_SECRET: z.string().min(16),
    SLACK_CLIENT_ID: z.string().optional().default(""),
    SLACK_CLIENT_SECRET: z.string().optional().default(""),
    SLACK_REDIRECT_URI: z.string().optional().default(""),
    TOKEN_ENCRYPTION_KEY: z.string().min(32),
    ETHEREAL_HOST: z.string().optional().default("smtp.ethereal.email"),
    ETHEREAL_PORT: z.coerce.number().int().positive().default(587),
    ETHEREAL_USER: z.string().optional().default(""),
    ETHEREAL_PASS: z.string().optional().default(""),
    SMTP_FROM_EMAIL: z.string().optional().default(""),
    BREVO_API_KEY: z.string().optional().default(""),
    WORKER_CONCURRENCY: z.coerce.number().int().positive().default(5),
    MIN_DELAY_BETWEEN_EMAILS_MS: z.coerce.number().int().nonnegative().default(2000),
    MAX_EMAILS_PER_HOUR_PER_SENDER: z.coerce.number().int().positive().default(200),
    ENABLE_DEV_AUTH: z.string().optional().default("false"),
    ADMIN_USER: z.string().optional().default(""),
    ADMIN_PASSWORD: z.string().optional().default(""),
    PROCESSING_LOCK_MS: z.coerce.number().int().positive().default(180_000),
    SMTP_TIMEOUT_MS: z.coerce.number().int().positive().default(30_000),
    MAX_RECIPIENTS_PER_CAMPAIGN: z.coerce.number().int().positive().default(5000),
  })
  .refine((data) => Boolean(data.REDIS_URL || data.REDIS_HOST), {
    message: "Either REDIS_URL or REDIS_HOST must be set",
    path: ["REDIS_HOST"],
  });

export type AppEnv = z.infer<typeof schema> & {
  googleEnabled: boolean;
  slackEnabled: boolean;
  devAuthEnabled: boolean;
  adminEnabled: boolean;
  crossOriginCookies: boolean;
  googleCallbackUrl: string;
  slackRedirectUri: string;
};

let cached: AppEnv | null = null;

export function getEnv(): AppEnv {
  if (cached) return cached;
  const parsed = schema.safeParse(process.env);
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
      .join("; ");
    throw new Error(`Invalid environment configuration: ${details}`);
  }

  const data = parsed.data;
  const googleEnabled = Boolean(data.GOOGLE_CLIENT_ID && data.GOOGLE_CLIENT_SECRET);
  const slackEnabled = Boolean(data.SLACK_CLIENT_ID && data.SLACK_CLIENT_SECRET);
  const devAuthEnabled = data.ENABLE_DEV_AUTH === "true" && data.NODE_ENV !== "production";
  const adminEnabled = Boolean(data.ADMIN_USER && data.ADMIN_PASSWORD);
  const crossOriginCookies =
    data.NODE_ENV === "production" &&
    new URL(data.FRONTEND_URL).origin !== new URL(data.BACKEND_URL).origin &&
    data.FRONTEND_URL.startsWith("https://") &&
    data.BACKEND_URL.startsWith("https://");

  cached = {
    ...data,
    googleEnabled,
    slackEnabled,
    devAuthEnabled,
    adminEnabled,
    crossOriginCookies,
    googleCallbackUrl:
      data.GOOGLE_CALLBACK_URL || `${data.BACKEND_URL}/api/auth/google/callback`,
    slackRedirectUri:
      data.SLACK_REDIRECT_URI || `${data.BACKEND_URL}/api/integrations/slack/callback`,
  };
  return cached;
}

export function resetEnvCache() {
  cached = null;
}

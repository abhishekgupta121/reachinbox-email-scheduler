import { z } from "zod";

export const attachmentSchema = z.object({
  filename: z.string().trim().min(1).max(255),
  contentType: z.string().trim().min(1).max(200),
  contentBase64: z.string().min(1).max(8_000_000),
  size: z.number().int().nonnegative().max(5 * 1024 * 1024),
});

export const scheduleSchema = z.object({
  subject: z.string().trim().min(1).max(200),
  body: z.string().trim().min(1).max(100_000),
  recipients: z.array(z.string().trim().min(1).max(2000)).min(1).max(5000),
  startTime: z.string().datetime(),
  delayBetweenEmails: z.number().int().min(0).max(86_400_000),
  hourlyLimit: z.number().int().min(1).max(10_000),
  senderId: z.string().min(1),
  idempotencyKey: z.string().trim().min(8).max(200).optional(),
  attachments: z
    .array(attachmentSchema)
    .max(5)
    .refine(
      (items) => items.reduce((sum, item) => sum + item.size, 0) <= 5 * 1024 * 1024,
      "Total attachment size must be 5 MB or less",
    )
    .optional(),
});

export const createSenderSchema = z.object({
  email: z.string().trim().email().max(320),
  name: z.string().trim().min(1).max(120),
  hourlyLimit: z.number().int().min(1).max(10_000).optional(),
  minimumDelay: z.number().int().min(0).max(86_400_000).optional(),
  smtpHost: z.string().trim().max(255).optional(),
  smtpPort: z.number().int().min(1).max(65535).optional(),
  smtpUser: z.string().trim().max(320).optional(),
  smtpPass: z.string().min(1).max(500).optional(),
});

export const updateSenderSchema = createSenderSchema.partial().refine((value) => Object.keys(value).length > 0, {
  message: "At least one field is required",
});

export const devLoginSchema = z.object({
  email: z.string().trim().email(),
  name: z.string().trim().min(1).max(120).optional(),
});

export const registerSchema = z.object({
  name: z.string().trim().min(1, "Name is required").max(120).optional(),
  email: z.string().trim().email("Enter a valid email address").max(320),
  password: z.string().min(8, "Password must be at least 8 characters").max(128),
});

export const loginSchema = z.object({
  email: z.string().trim().email("Enter a valid email address").max(320),
  password: z.string().min(1, "Password is required").max(128),
});

export const listQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  status: z.enum(["SCHEDULED", "PROCESSING", "SENT", "FAILED"]).optional(),
  campaignId: z.string().min(1).optional(),
  q: z.string().trim().max(200).optional(),
});

export const searchQuerySchema = listQuerySchema.extend({
  q: z.string().trim().max(200).optional(),
  scope: z.enum(["scheduled", "sent"]).optional(),
});

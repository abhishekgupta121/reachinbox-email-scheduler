import { z } from "zod";

export const composeSchema = z.object({
  subject: z.string().trim().min(1, "Subject is required").max(200),
  body: z.string().trim().min(1, "Email body is required").max(100_000),
  senderId: z.string().min(1, "Choose a sender"),
  startTime: z.string().min(1, "Choose a start time"),
  delayBetweenEmails: z.coerce.number().int().min(0).max(86_400_000),
  hourlyLimit: z.coerce.number().int().min(1).max(10_000),
});

export type ComposeValues = z.infer<typeof composeSchema>;

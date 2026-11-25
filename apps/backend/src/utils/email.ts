import { createHash } from "crypto";
import { z } from "zod";

const emailSchema = z.string().trim().email().max(320);

function emailPattern() {
  return /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
}

export function normalizeEmail(value: string): string | null {
  const match = value.trim().match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i);
  const candidate = (match?.[0] ?? value.trim()).toLowerCase();
  const parsed = emailSchema.safeParse(candidate);
  return parsed.success ? parsed.data : null;
}

export function partitionRecipients(inputs: string[]): {
  valid: string[];
  invalid: string[];
  duplicates: string[];
} {
  const valid: string[] = [];
  const invalid: string[] = [];
  const duplicates: string[] = [];
  const seen = new Set<string>();

  for (const raw of inputs) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const found = trimmed.match(emailPattern()) ?? [];
    if (found.length === 0) {
      invalid.push(trimmed);
      continue;
    }
    let accepted = 0;
    let duplicated = 0;
    for (const token of found) {
      const normalized = normalizeEmail(token);
      if (!normalized) {
        invalid.push(token);
        continue;
      }
      if (seen.has(normalized)) {
        duplicates.push(normalized);
        duplicated += 1;
        continue;
      }
      seen.add(normalized);
      valid.push(normalized);
      accepted += 1;
    }
    if (accepted === 0 && duplicated === 0 && found.length > 0 && !invalid.includes(trimmed)) {
      invalid.push(trimmed);
    }
  }

  return { valid, invalid, duplicates };
}

export function extractEmailsFromText(text: string): string[] {
  return text.match(emailPattern()) ?? [];
}

export function emailIdempotencyKey(parts: {
  userId: string;
  campaignKey: string;
  recipient: string;
}): string {
  return createHash("sha256")
    .update(`${parts.userId}|${parts.campaignKey}|${parts.recipient.toLowerCase()}`)
    .digest("hex");
}

export function bullJobIdForEmail(idempotencyKey: string): string {
  return `email-${idempotencyKey}`;
}

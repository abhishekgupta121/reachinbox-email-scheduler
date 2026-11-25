import { describe, expect, it } from "vitest";
import { emailIdempotencyKey, partitionRecipients } from "../src/utils/email";

describe("recipient parsing", () => {
  it("normalizes, dedupes, and separates invalid addresses", () => {
    const result = partitionRecipients([
      "Ada <ADA@Example.com>",
      "ada@example.com",
      "not-an-email",
      "second@example.com",
      "broken@",
    ]);

    expect(result.valid).toEqual(["ada@example.com", "second@example.com"]);
    expect(result.duplicates).toEqual(["ada@example.com"]);
    expect(result.invalid).toEqual(["not-an-email", "broken@"]);
  });
});

describe("idempotency keys", () => {
  it("is stable for the same user, campaign, and recipient", () => {
    const first = emailIdempotencyKey({
      userId: "user-1",
      campaignKey: "campaign-1",
      recipient: "Person@Example.com",
    });
    const second = emailIdempotencyKey({
      userId: "user-1",
      campaignKey: "campaign-1",
      recipient: "person@example.com",
    });
    expect(first).toBe(second);
    expect(first).toHaveLength(64);
  });

  it("changes when the recipient changes", () => {
    const left = emailIdempotencyKey({
      userId: "user-1",
      campaignKey: "campaign-1",
      recipient: "a@example.com",
    });
    const right = emailIdempotencyKey({
      userId: "user-1",
      campaignKey: "campaign-1",
      recipient: "b@example.com",
    });
    expect(left).not.toBe(right);
  });
});

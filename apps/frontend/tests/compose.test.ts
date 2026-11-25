import { describe, expect, it } from "vitest";
import { composeSchema } from "../lib/validators";

describe("composeSchema", () => {
  it("requires a subject, body, sender, and start time", () => {
    const result = composeSchema.safeParse({
      subject: "",
      body: "",
      senderId: "",
      startTime: "",
      delayBetweenEmails: 2000,
      hourlyLimit: 200,
    });
    expect(result.success).toBe(false);
  });

  it("accepts a complete schedule", () => {
    const result = composeSchema.safeParse({
      subject: "Hello",
      body: "Body",
      senderId: "sender-1",
      startTime: "2027-01-01T10:00",
      delayBetweenEmails: "2000",
      hourlyLimit: "200",
    });
    expect(result.success).toBe(true);
  });
});

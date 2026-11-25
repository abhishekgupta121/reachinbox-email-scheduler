import { describe, expect, it } from "vitest";
import { reconcileAction } from "../src/services/reconcileDecision";

describe("reconcileAction", () => {
  it("never requeues sent or failed emails", () => {
    expect(reconcileAction({ status: "SENT", jobState: "missing", lockStale: true })).toBe("none");
    expect(reconcileAction({ status: "FAILED", jobState: "failed", lockStale: true })).toBe("none");
    expect(reconcileAction({ status: "SENT", jobState: "completed", lockStale: false })).toBe("none");
  });

  it("leaves scheduled jobs that are still queued", () => {
    expect(reconcileAction({ status: "SCHEDULED", jobState: "delayed", lockStale: false })).toBe("none");
    expect(reconcileAction({ status: "SCHEDULED", jobState: "waiting", lockStale: false })).toBe("none");
    expect(reconcileAction({ status: "SCHEDULED", jobState: "active", lockStale: false })).toBe("none");
  });

  it("recreates a scheduled job only when the queue entry is gone or terminal", () => {
    expect(reconcileAction({ status: "SCHEDULED", jobState: "missing", lockStale: false })).toBe("requeue");
    expect(reconcileAction({ status: "SCHEDULED", jobState: "completed", lockStale: false })).toBe("requeue");
    expect(reconcileAction({ status: "SCHEDULED", jobState: "failed", lockStale: false })).toBe("requeue");
  });

  it("does not interrupt an active processing lock", () => {
    expect(reconcileAction({ status: "PROCESSING", jobState: "active", lockStale: true })).toBe("none");
    expect(reconcileAction({ status: "PROCESSING", jobState: "active", lockStale: false })).toBe("none");
  });

  it("resets a stale processing row and requeues when the job disappeared", () => {
    expect(reconcileAction({ status: "PROCESSING", jobState: "missing", lockStale: true })).toBe(
      "reset-and-requeue",
    );
    expect(reconcileAction({ status: "PROCESSING", jobState: "delayed", lockStale: true })).toBe(
      "reset-status",
    );
  });
});

export type StoredEmailStatus = "SCHEDULED" | "PROCESSING" | "SENT" | "FAILED";

export type QueueJobState =
  | "missing"
  | "waiting"
  | "delayed"
  | "active"
  | "completed"
  | "failed"
  | "prioritized"
  | "unknown";

export type ReconcileAction = "none" | "requeue" | "reset-status" | "reset-and-requeue";

/**
 * Decide how to repair one email without recreating jobs that are still queued.
 * PostgreSQL status is authoritative for whether a message may be sent again.
 */
export function reconcileAction(input: {
  status: StoredEmailStatus;
  jobState: QueueJobState;
  lockStale: boolean;
}): ReconcileAction {
  if (input.status === "SENT" || input.status === "FAILED") {
    return "none";
  }

  if (input.status === "SCHEDULED") {
    if (
      input.jobState === "missing" ||
      input.jobState === "completed" ||
      input.jobState === "failed"
    ) {
      return "requeue";
    }
    return "none";
  }

  // PROCESSING: a worker claimed the row. An active BullMQ lock means leave it alone.
  if (input.jobState === "active") {
    return "none";
  }

  if (!input.lockStale && (input.jobState === "waiting" || input.jobState === "prioritized")) {
    return "none";
  }

  if (
    input.jobState === "delayed" ||
    input.jobState === "waiting" ||
    input.jobState === "prioritized"
  ) {
    return "reset-status";
  }

  return "reset-and-requeue";
}

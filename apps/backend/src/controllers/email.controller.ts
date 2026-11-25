import type { EmailStatus } from "@prisma/client";
import type { Request, Response } from "express";
import { asRedisLike, getRedis } from "../config/redis";
import { prisma } from "../lib/prisma";
import { AppError } from "../lib/errors";
import { deleteEmailDocument } from "../integrations/elasticsearch";
import { getEmailQueue } from "../queues/queues";
import { getEmailStats, getOwnedEmail, listEmails, searchEmails } from "../services/emailQuery.service";
import { scheduleCampaign } from "../services/schedule.service";
import { readValidatedQuery } from "../middleware/validate";
import type { listQuerySchema, scheduleSchema, searchQuerySchema } from "../validation/schemas";
import type { z } from "zod";

type ListQuery = z.infer<typeof listQuerySchema>;
type SearchQuery = z.infer<typeof searchQuerySchema>;
type ScheduleBody = z.infer<typeof scheduleSchema>;

export async function scheduleEmails(req: Request, res: Response) {
  const body = req.body as ScheduleBody;
  const headerKey = req.header("idempotency-key")?.trim();
  const summary = await scheduleCampaign(
    { prisma, redis: asRedisLike(getRedis()) },
    req.user!.id,
    {
      ...body,
      startTime: new Date(body.startTime),
      idempotencyKey: body.idempotencyKey ?? (headerKey && headerKey.length >= 8 ? headerKey : undefined),
    },
  );
  res.status(summary.replayed ? 200 : 201).json(summary);
}

export async function scheduledEmails(req: Request, res: Response) {
  const query = readValidatedQuery<ListQuery>(req);
  const allowed: EmailStatus[] = ["SCHEDULED", "PROCESSING"];
  const statuses = query.status ? [query.status] : allowed;
  if (query.status && !allowed.includes(query.status)) {
    throw new AppError("VALIDATION_ERROR", 400, "Status is not valid for scheduled emails");
  }
  const result = await listEmails({
    userId: req.user!.id,
    statuses,
    page: query.page,
    pageSize: query.pageSize,
    campaignId: query.campaignId,
    q: query.q,
  });
  res.json(result);
}

export async function sentEmails(req: Request, res: Response) {
  const query = readValidatedQuery<ListQuery>(req);
  const allowed: EmailStatus[] = ["SENT", "FAILED"];
  if (query.status && !allowed.includes(query.status)) {
    throw new AppError("VALIDATION_ERROR", 400, "Status is not valid for sent emails");
  }
  const result = await listEmails({
    userId: req.user!.id,
    statuses: query.status ? [query.status] : allowed,
    page: query.page,
    pageSize: query.pageSize,
    campaignId: query.campaignId,
    q: query.q,
  });
  res.json(result);
}

export async function search(req: Request, res: Response) {
  const query = readValidatedQuery<SearchQuery>(req);
  const scopeStatuses: EmailStatus[] | undefined =
    query.scope === "scheduled"
      ? ["SCHEDULED", "PROCESSING"]
      : query.scope === "sent"
        ? ["SENT", "FAILED"]
        : undefined;
  if (query.status && scopeStatuses && !scopeStatuses.includes(query.status)) {
    throw new AppError("VALIDATION_ERROR", 400, "Status is not valid for the selected search scope");
  }
  try {
    const result = await searchEmails({
      userId: req.user!.id,
      query: query.q,
      status: query.status,
      statuses: query.status ? undefined : scopeStatuses,
      campaignId: query.campaignId,
      page: query.page,
      pageSize: query.pageSize,
    });
    res.json(result);
  } catch (error) {
    throw new AppError(
      "SEARCH_UNAVAILABLE",
      503,
      error instanceof Error ? error.message : "Elasticsearch search failed",
    );
  }
}

export async function emailById(req: Request, res: Response) {
  const email = await getOwnedEmail(req.user!.id, req.params.id);
  if (!email) throw new AppError("EMAIL_NOT_FOUND", 404, "Email was not found");
  res.json({ email });
}

export async function stats(req: Request, res: Response) {
  res.json(await getEmailStats(req.user!.id));
}

export async function deleteEmail(req: Request, res: Response) {
  const existing = await prisma.scheduledEmail.findFirst({
    where: { id: req.params.id, userId: req.user!.id },
    select: { id: true, campaignId: true, bullmqJobId: true },
  });
  if (!existing) throw new AppError("EMAIL_NOT_FOUND", 404, "Email was not found");

  if (existing.bullmqJobId) {
    const job = await getEmailQueue().getJob(existing.bullmqJobId).catch(() => null);
    if (job) {
      await job.remove().catch(() => undefined);
    }
  }

  await prisma.scheduledEmail.delete({ where: { id: existing.id } });
  const remaining = await prisma.scheduledEmail.count({
    where: { campaignId: existing.campaignId },
  });
  if (remaining === 0) {
    await prisma.emailCampaign.deleteMany({
      where: { id: existing.campaignId, userId: req.user!.id },
    });
  }
  await deleteEmailDocument(existing.id).catch(() => undefined);
  res.json({ deleted: true });
}

import type { Request, Response } from "express";
import { asRedisLike, getRedis } from "../config/redis";
import { prisma } from "../lib/prisma";
import { AppError } from "../lib/errors";
import { scheduleCampaign } from "../services/schedule.service";
import { readValidatedQuery } from "../middleware/validate";
import type { scheduleSchema } from "../validation/schemas";
import type { z } from "zod";

type ScheduleBody = z.infer<typeof scheduleSchema>;

export async function createCampaign(req: Request, res: Response) {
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

export async function listCampaigns(req: Request, res: Response) {
  const query = readValidatedQuery<{ page: number; pageSize: number }>(req);
  const where = { userId: req.user!.id };
  const [total, rows] = await prisma.$transaction([
    prisma.emailCampaign.count({ where }),
    prisma.emailCampaign.findMany({
      where,
      orderBy: { createdAt: "desc" },
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
    }),
  ]);
  res.json({
    data: rows.map(presentCampaign),
    total,
    page: query.page,
    pageSize: query.pageSize,
  });
}

export async function getCampaign(req: Request, res: Response) {
  const campaign = await prisma.emailCampaign.findFirst({
    where: { id: req.params.id, userId: req.user!.id },
  });
  if (!campaign) throw new AppError("CAMPAIGN_NOT_FOUND", 404, "Campaign was not found");
  const grouped = await prisma.scheduledEmail.groupBy({
    by: ["status"],
    where: { campaignId: campaign.id, userId: req.user!.id },
    _count: { _all: true },
  });
  res.json({
    campaign: presentCampaign(campaign),
    counts: Object.fromEntries(grouped.map((row) => [row.status, row._count._all])),
  });
}

function presentCampaign(campaign: {
  id: string;
  subject: string;
  body: string;
  startTime: Date;
  delayBetweenEmails: number;
  hourlyLimit: number;
  totalEmails: number;
  status: string;
  createdAt: Date;
  updatedAt: Date;
}) {
  return {
    id: campaign.id,
    subject: campaign.subject,
    body: campaign.body,
    startTime: campaign.startTime.toISOString(),
    delayBetweenEmails: campaign.delayBetweenEmails,
    hourlyLimit: campaign.hourlyLimit,
    totalEmails: campaign.totalEmails,
    status: campaign.status,
    createdAt: campaign.createdAt.toISOString(),
    updatedAt: campaign.updatedAt.toISOString(),
  };
}

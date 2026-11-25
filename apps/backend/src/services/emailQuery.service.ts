import type { EmailStatus, Prisma } from "@prisma/client";
import { getEmailQueue } from "../queues/queues";
import { prisma } from "../lib/prisma";
import { searchEmailDocuments } from "../integrations/elasticsearch";
import { logger } from "../config/logger";

const emailInclude = {
  campaign: { select: { id: true, subject: true, attachments: true } },
  sender: { select: { id: true, email: true, name: true } },
} satisfies Prisma.ScheduledEmailInclude;

export function presentEmail(email: Prisma.ScheduledEmailGetPayload<{ include: typeof emailInclude }>) {
  const rawAttachments = Array.isArray(email.campaign?.attachments)
    ? (email.campaign.attachments as Array<{ filename?: string; contentType?: string; size?: number }>)
    : [];
  return {
    id: email.id,
    campaignId: email.campaignId,
    campaignSubject: email.campaign.subject,
    senderId: email.senderId,
    senderEmail: email.sender.email,
    senderName: email.sender.name,
    recipient: email.recipient,
    subject: email.subject,
    body: email.body,
    sequence: email.sequence,
    scheduledAt: email.scheduledAt.toISOString(),
    sentAt: email.sentAt?.toISOString() ?? null,
    status: email.status,
    attempts: email.attempts,
    errorMessage: email.errorMessage,
    messageId: email.messageId,
    previewUrl: email.previewUrl,
    attachments: rawAttachments.map((file) => ({
      filename: file.filename ?? "attachment",
      contentType: file.contentType ?? "application/octet-stream",
      size: Number(file.size ?? 0),
    })),
    createdAt: email.createdAt.toISOString(),
    updatedAt: email.updatedAt.toISOString(),
  };
}

export async function listEmails(input: {
  userId: string;
  statuses: EmailStatus[];
  page: number;
  pageSize: number;
  campaignId?: string;
  q?: string;
}) {
  const where: Prisma.ScheduledEmailWhereInput = {
    userId: input.userId,
    status: { in: input.statuses },
    ...(input.campaignId ? { campaignId: input.campaignId } : {}),
    ...(input.q
      ? {
          OR: [
            { recipient: { contains: input.q, mode: "insensitive" } },
            { subject: { contains: input.q, mode: "insensitive" } },
          ],
        }
      : {}),
  };

  const [total, rows] = await prisma.$transaction([
    prisma.scheduledEmail.count({ where }),
    prisma.scheduledEmail.findMany({
      where,
      include: emailInclude,
      orderBy: [{ scheduledAt: "desc" }, { sequence: "asc" }],
      skip: (input.page - 1) * input.pageSize,
      take: input.pageSize,
    }),
  ]);

  return {
    data: rows.map(presentEmail),
    total,
    page: input.page,
    pageSize: input.pageSize,
  };
}

export async function getOwnedEmail(userId: string, id: string) {
  const email = await prisma.scheduledEmail.findFirst({
    where: { id, userId },
    include: emailInclude,
  });
  return email ? presentEmail(email) : null;
}

export async function searchEmails(input: {
  userId: string;
  query?: string;
  status?: EmailStatus;
  statuses?: EmailStatus[];
  campaignId?: string;
  page: number;
  pageSize: number;
}) {
  return searchEmailDocuments(input);
}

export async function getEmailStats(userId: string) {
  const grouped = await prisma.scheduledEmail.groupBy({
    by: ["status"],
    where: { userId },
    _count: { _all: true },
  });
  const counts = new Map(grouped.map((row) => [row.status, row._count._all]));
  let queue = { waiting: 0, active: 0, delayed: 0, failed: 0, completed: 0 };
  try {
    const jobCounts = await getEmailQueue().getJobCounts(
      "waiting",
      "active",
      "delayed",
      "failed",
      "completed",
    );
    queue = {
      waiting: jobCounts.waiting ?? 0,
      active: jobCounts.active ?? 0,
      delayed: jobCounts.delayed ?? 0,
      failed: jobCounts.failed ?? 0,
      completed: jobCounts.completed ?? 0,
    };
  } catch (error) {
    logger.warn({ err: error }, "Unable to read BullMQ counts");
  }

  return {
    scheduled: counts.get("SCHEDULED") ?? 0,
    processing: counts.get("PROCESSING") ?? 0,
    sent: counts.get("SENT") ?? 0,
    failed: counts.get("FAILED") ?? 0,
    queue,
  };
}

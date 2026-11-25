import { Worker } from "bullmq";
import { logger } from "../config/logger";
import { createRedisConnection } from "../config/redis";
import { prisma } from "../lib/prisma";
import { indexEmailDocument } from "../integrations/elasticsearch";
import { INDEX_QUEUE_NAME, type IndexJobData } from "../queues/queues";

export async function processIndexJob(job: { data: IndexJobData }) {
  const email = await prisma.scheduledEmail.findUnique({
    where: { id: job.data.emailId },
    include: {
      sender: { select: { email: true, name: true } },
      campaign: { select: { subject: true } },
    },
  });
  if (!email) return;

  await indexEmailDocument({
    id: email.id,
    userId: email.userId,
    campaignId: email.campaignId,
    campaignSubject: email.campaign.subject,
    senderId: email.senderId,
    senderEmail: email.sender.email,
    senderName: email.sender.name,
    recipient: email.recipient,
    subject: email.subject,
    body: email.body,
    status: email.status,
    scheduledAt: email.scheduledAt.toISOString(),
    sentAt: email.sentAt?.toISOString() ?? null,
    createdAt: email.createdAt.toISOString(),
    previewUrl: email.previewUrl,
    errorMessage: email.errorMessage,
  });

  await prisma.scheduledEmail.update({
    where: { id: email.id },
    data: { indexedAt: new Date() },
  });
}

export function startIndexWorker() {
  const worker = new Worker<IndexJobData>(INDEX_QUEUE_NAME, processIndexJob, {
    connection: createRedisConnection("index-worker"),
    concurrency: 2,
  });
  worker.on("failed", (job, error) => {
    logger.error({ err: error, emailId: job?.data.emailId }, "Index job failed");
  });
  logger.info("Index worker started");
  return worker;
}

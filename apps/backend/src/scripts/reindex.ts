import { getEnv } from "../config/env";
import { prisma } from "../lib/prisma";
import { indexEmailDocument } from "../integrations/elasticsearch";
import { logger } from "../config/logger";

async function main() {
  getEnv();
  const batchSize = 200;
  let cursor: string | undefined;
  let indexed = 0;

  for (;;) {
    const rows = await prisma.scheduledEmail.findMany({
      take: batchSize,
      ...(cursor ? { skip: 1, cursor: { id: cursor } } : {}),
      orderBy: { id: "asc" },
      include: {
        sender: { select: { email: true, name: true } },
        campaign: { select: { subject: true } },
      },
    });
    if (rows.length === 0) break;

    for (const email of rows) {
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
      indexed += 1;
    }
    cursor = rows[rows.length - 1]?.id;
    logger.info({ indexed }, "Reindex progress");
  }

  logger.info({ indexed }, "Reindex complete");
  await prisma.$disconnect();
}

main().catch(async (error) => {
  logger.error({ err: error }, "Reindex failed");
  await prisma.$disconnect();
  process.exit(1);
});

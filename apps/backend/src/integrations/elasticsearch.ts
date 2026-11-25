import { Client } from "@elastic/elasticsearch";
import { getEnv } from "../config/env";
import { logger } from "../config/logger";

export const EMAIL_INDEX = "reachinbox-emails";

let client: Client | null = null;
let indexReady: Promise<void> | null = null;

export function getElasticsearchAuth(env: {
  ELASTICSEARCH_API_KEY?: string;
  ELASTICSEARCH_USERNAME?: string;
  ELASTICSEARCH_PASSWORD?: string;
}) {
  if (env.ELASTICSEARCH_API_KEY) {
    return { apiKey: env.ELASTICSEARCH_API_KEY };
  }
  if (env.ELASTICSEARCH_USERNAME && env.ELASTICSEARCH_PASSWORD) {
    return { username: env.ELASTICSEARCH_USERNAME, password: env.ELASTICSEARCH_PASSWORD };
  }
  return undefined;
}

export function getElasticsearch(): Client {
  if (!client) {
    const env = getEnv();
    client = new Client({
      node: env.ELASTICSEARCH_NODE,
      auth: getElasticsearchAuth(env),
      requestTimeout: 10_000,
    });
  }
  return client;
}

export async function ensureEmailIndex(): Promise<void> {
  if (!indexReady) {
    indexReady = createIndex().catch((error) => {
      indexReady = null;
      throw error;
    });
  }
  await indexReady;
}

async function createIndex() {
  const elastic = getElasticsearch();
  const exists = await elastic.indices.exists({ index: EMAIL_INDEX });
  if (exists) return;
  await elastic.indices.create({
    index: EMAIL_INDEX,
    mappings: {
      properties: {
        id: { type: "keyword" },
        userId: { type: "keyword" },
        campaignId: { type: "keyword" },
        campaignSubject: { type: "text" },
        senderId: { type: "keyword" },
        senderEmail: { type: "keyword" },
        senderName: { type: "text" },
        recipient: { type: "keyword" },
        subject: { type: "text" },
        body: { type: "text" },
        status: { type: "keyword" },
        scheduledAt: { type: "date" },
        sentAt: { type: "date" },
        createdAt: { type: "date" },
        previewUrl: { type: "keyword", index: false },
        errorMessage: { type: "text" },
      },
    },
  });
  logger.info({ index: EMAIL_INDEX }, "Created Elasticsearch index");
}

export type EmailDocument = {
  id: string;
  userId: string;
  campaignId: string;
  campaignSubject?: string | null;
  senderId: string;
  senderEmail?: string | null;
  senderName?: string | null;
  recipient: string;
  subject: string;
  body: string;
  status: string;
  scheduledAt: string;
  sentAt?: string | null;
  createdAt: string;
  previewUrl?: string | null;
  errorMessage?: string | null;
};

export async function indexEmailDocument(doc: EmailDocument): Promise<void> {
  await ensureEmailIndex();
  await getElasticsearch().index({
    index: EMAIL_INDEX,
    id: doc.id,
    document: doc,
    refresh: false,
  });
}

export async function deleteEmailDocument(id: string): Promise<void> {
  await ensureEmailIndex();
  await getElasticsearch()
    .delete({ index: EMAIL_INDEX, id, refresh: false })
    .catch(() => undefined);
}

export async function searchEmailDocuments(input: {
  userId: string;
  query?: string;
  status?: string;
  statuses?: string[];
  campaignId?: string;
  page: number;
  pageSize: number;
}) {
  await ensureEmailIndex();
  const filters: Array<Record<string, unknown>> = [{ term: { userId: input.userId } }];
  if (input.status) {
    filters.push({ term: { status: input.status } });
  } else if (input.statuses && input.statuses.length > 0) {
    filters.push({ terms: { status: input.statuses } });
  }
  if (input.campaignId) filters.push({ term: { campaignId: input.campaignId } });

  const must = input.query
    ? [
        {
          multi_match: {
            query: input.query,
            fields: ["recipient^3", "subject^2", "body", "senderEmail", "campaignSubject"],
            fuzziness: "AUTO",
          },
        },
      ]
    : [{ match_all: {} }];

  const from = (input.page - 1) * input.pageSize;
  const result = await getElasticsearch().search<EmailDocument>({
    index: EMAIL_INDEX,
    from,
    size: input.pageSize,
    query: { bool: { must, filter: filters } },
    sort: [{ scheduledAt: { order: "desc" } }],
  });

  const total =
    typeof result.hits.total === "number" ? result.hits.total : result.hits.total?.value ?? 0;

  return {
    data: result.hits.hits.map((hit) => hit._source).filter((doc): doc is EmailDocument => Boolean(doc)),
    total,
    page: input.page,
    pageSize: input.pageSize,
  };
}

export async function pingElasticsearch(): Promise<boolean> {
  try {
    await getElasticsearch().ping();
    return true;
  } catch (error) {
    logger.warn({ err: error }, "Elasticsearch ping failed");
    return false;
  }
}

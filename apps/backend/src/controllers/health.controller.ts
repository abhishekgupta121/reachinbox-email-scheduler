import type { Request, Response } from "express";
import { prisma } from "../lib/prisma";
import { getRedis } from "../config/redis";
import { pingElasticsearch } from "../integrations/elasticsearch";

export async function health(_req: Request, res: Response) {
  const checks = {
    postgres: "down" as "up" | "down",
    redis: "down" as "up" | "down",
    elasticsearch: "down" as "up" | "down",
  };

  try {
    await prisma.$queryRaw`SELECT 1`;
    checks.postgres = "up";
  } catch {
    checks.postgres = "down";
  }

  try {
    const pong = await getRedis().ping();
    checks.redis = pong === "PONG" ? "up" : "down";
  } catch {
    checks.redis = "down";
  }

  checks.elasticsearch = (await pingElasticsearch()) ? "up" : "down";
  const ok = checks.postgres === "up" && checks.redis === "up";
  res.status(ok ? 200 : 503).json({
    status: ok ? (checks.elasticsearch === "up" ? "ok" : "degraded") : "down",
    checks,
  });
}

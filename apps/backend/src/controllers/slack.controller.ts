import type { Request, Response } from "express";
import { getEnv } from "../config/env";
import { logger } from "../config/logger";
import { buildSlackAuthUrl, exchangeSlackCode } from "../integrations/slack";
import {
  consumeOAuthState,
  createOAuthState,
  saveOAuthState,
  statesMatch,
} from "../integrations/google";
import { prisma } from "../lib/prisma";
import { encryptToken } from "../services/slack.service";
import { asRedisLike, getRedis } from "../config/redis";
import { clearCookieOptions, oauthCookieOptions } from "../middleware/auth";
import { configError } from "../middleware/errorHandler";

export async function slackStatus(req: Request, res: Response) {
  const integration = await prisma.slackIntegration.findUnique({ where: { userId: req.user!.id } });
  if (!integration) {
    res.json({ connected: false, teamId: null, teamName: null, channel: null, connectedAt: null });
    return;
  }
  res.json({
    connected: true,
    teamId: integration.teamId,
    teamName: integration.teamName,
    channel: integration.channel,
    connectedAt: integration.connectedAt.toISOString(),
  });
}

export async function slackConnect(req: Request, res: Response) {
  const env = getEnv();
  if (!env.slackEnabled) {
    throw configError("Slack OAuth is not configured. Set SLACK_CLIENT_ID and SLACK_CLIENT_SECRET.");
  }
  const state = createOAuthState();
  await saveOAuthState(asRedisLike(getRedis()), "slack", state, req.user!.id);
  res.cookie("slack_oauth_state", state, oauthCookieOptions());
  const url = buildSlackAuthUrl({
    clientId: env.SLACK_CLIENT_ID,
    redirectUri: env.slackRedirectUri,
    state,
  });
  res.redirect(url);
}

export async function slackCallback(req: Request, res: Response) {
  const env = getEnv();
  const failure = `${env.FRONTEND_URL}/dashboard?slack=error`;
  try {
    if (!req.user) {
      res.redirect(`${env.FRONTEND_URL}/?auth_error=required`);
      return;
    }
    const state = typeof req.query.state === "string" ? req.query.state : "";
    const code = typeof req.query.code === "string" ? req.query.code : "";
    const cookieState = req.signedCookies?.slack_oauth_state as string | undefined;
    if (!statesMatch(state, cookieState) || !code) {
      res.redirect(failure);
      return;
    }
    const storedUserId = await consumeOAuthState(asRedisLike(getRedis()), "slack", state);
    if (!storedUserId || storedUserId !== req.user.id) {
      res.redirect(failure);
      return;
    }
    const result = await exchangeSlackCode({
      code,
      clientId: env.SLACK_CLIENT_ID,
      clientSecret: env.SLACK_CLIENT_SECRET,
      redirectUri: env.slackRedirectUri,
    });
    await prisma.slackIntegration.upsert({
      where: { userId: req.user.id },
      update: {
        accessToken: encryptToken(result.accessToken),
        webhookUrl: result.webhookUrl ? encryptToken(result.webhookUrl) : null,
        teamId: result.teamId,
        teamName: result.teamName,
        channel: result.channel,
        channelId: result.channelId,
        botUserId: result.botUserId,
        connectedAt: new Date(),
      },
      create: {
        userId: req.user.id,
        accessToken: encryptToken(result.accessToken),
        webhookUrl: result.webhookUrl ? encryptToken(result.webhookUrl) : null,
        teamId: result.teamId,
        teamName: result.teamName,
        channel: result.channel,
        channelId: result.channelId,
        botUserId: result.botUserId,
      },
    });
    res.clearCookie("slack_oauth_state", clearCookieOptions());
    res.redirect(`${env.FRONTEND_URL}/dashboard?slack=connected`);
  } catch (error) {
    logger.error({ err: error }, "Slack OAuth callback failed");
    res.redirect(failure);
  }
}

export async function slackDisconnect(req: Request, res: Response) {
  await prisma.slackIntegration.deleteMany({ where: { userId: req.user!.id } });
  res.json({ connected: false });
}

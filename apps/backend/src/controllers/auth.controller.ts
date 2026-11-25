import type { Request, Response } from "express";
import { getEnv } from "../config/env";
import { asRedisLike, getRedis } from "../config/redis";
import {
  buildGoogleAuthUrl,
  consumeOAuthState,
  createOAuthState,
  exchangeGoogleCode,
  saveOAuthState,
  statesMatch,
} from "../integrations/google";
import { prisma } from "../lib/prisma";
import { signSession } from "../lib/jwt";
import { hashPassword, verifyPassword } from "../lib/crypto";
import { AppError } from "../lib/errors";
import { clearCookieOptions, oauthCookieOptions, SESSION_COOKIE, sessionCookieOptions } from "../middleware/auth";
import { configError } from "../middleware/errorHandler";
import { ensureDefaultSender, publicUser, upsertUser } from "../services/user.service";

export async function googleStart(req: Request, res: Response) {
  const url = await beginGoogle(res);
  if (req.method === "POST") {
    res.json({ url });
    return;
  }
  res.redirect(url);
}

export async function googleCallback(req: Request, res: Response) {
  const env = getEnv();
  const frontendError = `${env.FRONTEND_URL}/?auth_error=google`;
  try {
    const state = typeof req.query.state === "string" ? req.query.state : "";
    const code = typeof req.query.code === "string" ? req.query.code : "";
    const cookieState = req.signedCookies?.oauth_state as string | undefined;
    if (!statesMatch(state, cookieState)) {
      res.redirect(frontendError);
      return;
    }
    const stored = await consumeOAuthState(asRedisLike(getRedis()), "google", state);
    if (stored !== "google-login" || !code) {
      res.redirect(frontendError);
      return;
    }
    if (!env.googleEnabled) {
      res.redirect(frontendError);
      return;
    }
    const profile = await exchangeGoogleCode({
      code,
      clientId: env.GOOGLE_CLIENT_ID,
      clientSecret: env.GOOGLE_CLIENT_SECRET,
      redirectUri: env.googleCallbackUrl,
    });
    if (!profile.emailVerified) {
      res.redirect(`${env.FRONTEND_URL}/?auth_error=unverified`);
      return;
    }
    const user = await upsertUser(prisma, {
      email: profile.email,
      name: profile.name,
      avatar: profile.picture,
      googleId: profile.sub,
    });
    const token = signSession({ sub: user.id, email: user.email, name: user.name });
    res.clearCookie("oauth_state", clearCookieOptions());
    res.cookie(SESSION_COOKIE, token, sessionCookieOptions());
    res.redirect(`${env.FRONTEND_URL}/dashboard`);
  } catch {
    res.redirect(frontendError);
  }
}

export async function me(req: Request, res: Response) {
  const user = await prisma.user.findUnique({ where: { id: req.user!.id } });
  if (!user) throw new AppError("UNAUTHENTICATED", 401, "Authentication required");
  res.json({ user: publicUser(user) });
}

export async function logout(_req: Request, res: Response) {
  res.clearCookie(SESSION_COOKIE, clearCookieOptions());
  res.json({ ok: true });
}

export async function register(req: Request, res: Response) {
  const body = req.body as { email: string; password: string; name?: string };
  const email = body.email.toLowerCase();
  const existing = await prisma.user.findUnique({ where: { email } });
  if (existing) {
    throw new AppError(
      "EMAIL_EXISTS",
      409,
      existing.passwordHash
        ? "An account with this email already exists. Please log in."
        : "An account with this email already exists via Google. Please sign in with Google.",
    );
  }
  const passwordHash = await hashPassword(body.password);
  const user = await prisma.user.create({
    data: {
      email,
      name: body.name ?? email.split("@")[0],
      passwordHash,
    },
  });
  await ensureDefaultSender(prisma, user.id, user.email, user.name);
  const token = signSession({ sub: user.id, email: user.email, name: user.name });
  res.cookie(SESSION_COOKIE, token, sessionCookieOptions());
  res.status(201).json({ user: publicUser(user) });
}

export async function login(req: Request, res: Response) {
  const body = req.body as { email: string; password: string };
  const email = body.email.toLowerCase();
  const user = await prisma.user.findUnique({ where: { email } });
  if (!user || !user.passwordHash) {
    throw new AppError("INVALID_CREDENTIALS", 401, "Invalid email or password");
  }
  const ok = await verifyPassword(body.password, user.passwordHash);
  if (!ok) {
    throw new AppError("INVALID_CREDENTIALS", 401, "Invalid email or password");
  }
  await ensureDefaultSender(prisma, user.id, user.email, user.name);
  const token = signSession({ sub: user.id, email: user.email, name: user.name });
  res.cookie(SESSION_COOKIE, token, sessionCookieOptions());
  res.json({ user: publicUser(user) });
}

export async function devLogin(req: Request, res: Response) {
  const env = getEnv();
  if (!env.devAuthEnabled) {
    throw configError("Development login is disabled");
  }
  const body = req.body as { email: string; name?: string };
  const user = await upsertUser(prisma, {
    email: body.email,
    name: body.name ?? body.email.split("@")[0],
    avatar: null,
    googleId: null,
  });
  const token = signSession({ sub: user.id, email: user.email, name: user.name });
  res.cookie(SESSION_COOKIE, token, sessionCookieOptions());
  res.json({ user: publicUser(user) });
}

export function providers(_req: Request, res: Response) {
  const env = getEnv();
  res.json({ google: env.googleEnabled, dev: env.devAuthEnabled });
}

async function beginGoogle(res: Response) {
  const env = getEnv();
  if (!env.googleEnabled) {
    throw configError("Google OAuth is not configured. Set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET.");
  }
  const state = createOAuthState();
  await saveOAuthState(asRedisLike(getRedis()), "google", state, "google-login");
  res.cookie("oauth_state", state, oauthCookieOptions());
  return buildGoogleAuthUrl({
    clientId: env.GOOGLE_CLIENT_ID,
    redirectUri: env.googleCallbackUrl,
    state,
  });
}

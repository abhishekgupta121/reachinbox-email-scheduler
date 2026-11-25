import type { NextFunction, Request, Response } from "express";
import { getEnv } from "../config/env";
import { AppError } from "../lib/errors";
import { verifySession } from "../lib/jwt";

export const SESSION_COOKIE = "session";

export function requireUser(req: Request, _res: Response, next: NextFunction) {
  const header = req.header("authorization");
  const bearer = header?.toLowerCase().startsWith("bearer ") ? header.slice(7).trim() : undefined;
  const token = req.cookies?.[SESSION_COOKIE] || bearer;
  if (!token) {
    next(new AppError("UNAUTHENTICATED", 401, "Authentication required"));
    return;
  }
  try {
    const claims = verifySession(token);
    req.user = { id: claims.sub, email: claims.email, name: claims.name };
    next();
  } catch {
    next(new AppError("UNAUTHENTICATED", 401, "Authentication required"));
  }
}

export function optionalUser(req: Request, _res: Response, next: NextFunction) {
  const header = req.header("authorization");
  const bearer = header?.toLowerCase().startsWith("bearer ") ? header.slice(7).trim() : undefined;
  const token = req.cookies?.[SESSION_COOKIE] || bearer;
  if (!token) {
    next();
    return;
  }
  try {
    const claims = verifySession(token);
    req.user = { id: claims.sub, email: claims.email, name: claims.name };
  } catch {
    // Let downstream handler decide (e.g. OAuth callback redirects to login).
  }
  next();
}

export function sessionCookieOptions() {
  const env = getEnv();
  return {
    httpOnly: true,
    sameSite: (env.crossOriginCookies ? "none" : "lax") as "none" | "lax",
    secure: env.NODE_ENV === "production",
    path: "/",
    maxAge: 7 * 24 * 60 * 60 * 1000,
  };
}

export function oauthCookieOptions() {
  const env = getEnv();
  return {
    httpOnly: true,
    sameSite: (env.crossOriginCookies ? "none" : "lax") as "none" | "lax",
    secure: env.NODE_ENV === "production",
    signed: true,
    path: "/",
    maxAge: 10 * 60 * 1000,
  };
}

export function clearCookieOptions() {
  const env = getEnv();
  return {
    httpOnly: true,
    sameSite: (env.crossOriginCookies ? "none" : "lax") as "none" | "lax",
    secure: env.NODE_ENV === "production",
    path: "/",
  };
}

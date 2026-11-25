import { timingSafeEqual } from "crypto";
import type { NextFunction, Request, Response } from "express";
import { getEnv } from "../config/env";

export function requireAdmin(req: Request, res: Response, next: NextFunction) {
  const env = getEnv();
  if (!env.adminEnabled) {
    res.status(404).json({ error: { code: "NOT_FOUND", message: "Queue dashboard is disabled" } });
    return;
  }
  const header = req.headers.authorization;
  if (!header?.startsWith("Basic ")) {
    res.setHeader("WWW-Authenticate", 'Basic realm="ReachInbox queues"');
    res.status(401).send("Authentication required");
    return;
  }
  const decoded = Buffer.from(header.slice(6), "base64").toString("utf8");
  const separator = decoded.indexOf(":");
  const user = separator >= 0 ? decoded.slice(0, separator) : "";
  const password = separator >= 0 ? decoded.slice(separator + 1) : "";
  if (!safeEqual(user, env.ADMIN_USER) || !safeEqual(password, env.ADMIN_PASSWORD)) {
    res.setHeader("WWW-Authenticate", 'Basic realm="ReachInbox queues"');
    res.status(401).send("Authentication required");
    return;
  }
  next();
}

function safeEqual(left: string, right: string) {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

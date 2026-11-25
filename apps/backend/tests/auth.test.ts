import cookieParser from "cookie-parser";
import express from "express";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { resetEnvCache } from "../src/config/env";
import { signSession } from "../src/lib/jwt";
import { SESSION_COOKIE, requireUser, sessionCookieOptions } from "../src/middleware/auth";
import { errorHandler } from "../src/middleware/errorHandler";

function buildApp() {
  const app = express();
  app.use(cookieParser("test-session-secret-value"));
  app.get("/private", requireUser, (req, res) => {
    res.json({ id: req.user?.id, email: req.user?.email });
  });
  app.use(errorHandler);
  return app;
}

describe("session authentication", () => {
  it("rejects anonymous requests", async () => {
    const response = await request(buildApp()).get("/private");
    expect(response.status).toBe(401);
    expect(response.body.error.code).toBe("UNAUTHENTICATED");
  });

  it("accepts a signed session cookie", async () => {
    const token = signSession({ sub: "user-1", email: "ada@example.com", name: "Ada" });
    const response = await request(buildApp()).get("/private").set("Cookie", `${SESSION_COOKIE}=${token}`);
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ id: "user-1", email: "ada@example.com" });
  });

  it("uses SameSite=None and Secure in cross-origin HTTPS production deployments", () => {
    const prevNodeEnv = process.env.NODE_ENV;
    const prevFront = process.env.FRONTEND_URL;
    const prevBack = process.env.BACKEND_URL;
    try {
      process.env.NODE_ENV = "production";
      process.env.FRONTEND_URL = "https://reachinbox.vercel.app";
      process.env.BACKEND_URL = "https://api.reachinbox.railway.app";
      resetEnvCache();
      expect(sessionCookieOptions()).toMatchObject({
        httpOnly: true,
        sameSite: "none",
        secure: true,
      });
    } finally {
      process.env.NODE_ENV = prevNodeEnv;
      process.env.FRONTEND_URL = prevFront;
      process.env.BACKEND_URL = prevBack;
      resetEnvCache();
    }
  });
});

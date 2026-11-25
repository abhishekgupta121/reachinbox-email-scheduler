import cookieParser from "cookie-parser";
import cors from "cors";
import express from "express";
import helmet from "helmet";
import pinoHttp from "pino-http";
import { getEnv } from "./config/env";
import { logger } from "./config/logger";
import { errorHandler, notFoundHandler } from "./middleware/errorHandler";
import { apiRateLimit } from "./middleware/rateLimit";
import { mountQueueDashboard } from "./routes/admin.routes";
import { apiRouter } from "./routes";

export function createApp() {
  const env = getEnv();
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", 1);
  app.use(
    helmet({
      contentSecurityPolicy: false,
      crossOriginEmbedderPolicy: false,
    }),
  );
  const allowedOrigins = env.FRONTEND_URL.split(",").map((origin) => origin.trim().replace(/\/+$/, ""));
  app.use(
    cors({
      origin: allowedOrigins.length === 1 ? allowedOrigins[0] : allowedOrigins,
      credentials: true,
    }),
  );
  app.use(express.json({ limit: "10mb" }));
  app.use(cookieParser(env.SESSION_SECRET));
  if (env.NODE_ENV !== "test") {
    app.use(pinoHttp({ logger }));
  }
  app.use("/api", apiRateLimit, apiRouter);
  mountQueueDashboard(app);
  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}

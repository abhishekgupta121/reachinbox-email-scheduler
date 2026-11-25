import type { NextFunction, Request, Response } from "express";
import { ZodError } from "zod";
import { logger } from "../config/logger";
import { AppError, isAppError } from "../lib/errors";

export function notFoundHandler(_req: Request, res: Response) {
  res.status(404).json({ error: { code: "NOT_FOUND", message: "Route not found" } });
}

export function errorHandler(error: unknown, _req: Request, res: Response, _next: NextFunction) {
  if (isAppError(error)) {
    res.status(error.status).json({
      error: { code: error.code, message: error.message, details: error.details ?? null },
    });
    return;
  }

  if (error instanceof ZodError) {
    res.status(400).json({
      error: {
        code: "VALIDATION_ERROR",
        message: "Request validation failed",
        details: error.flatten(),
      },
    });
    return;
  }

  logger.error({ err: error }, "Unhandled request error");
  const message = error instanceof Error ? error.message : "Unexpected server error";
  res.status(500).json({
    error: {
      code: "INTERNAL_ERROR",
      message: process.env.NODE_ENV === "production" ? "Unexpected server error" : message,
    },
  });
}

export function configError(message: string, code = "NOT_CONFIGURED") {
  return new AppError(code, 503, message);
}

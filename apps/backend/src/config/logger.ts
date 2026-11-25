import pino from "pino";

const level = process.env.NODE_ENV === "test" ? "silent" : process.env.LOG_LEVEL || "info";

export const logger = pino({
  level,
  redact: {
    paths: [
      "req.headers.authorization",
      "req.headers.cookie",
      "password",
      "smtpPass",
      "accessToken",
      "refreshToken",
      "*.smtpPass",
      "*.accessToken",
      "ETHEREAL_PASS",
    ],
    remove: true,
  },
  transport:
    process.env.NODE_ENV === "development"
      ? { target: "pino-pretty", options: { colorize: true, translateTime: "SYS:standard" } }
      : undefined,
});

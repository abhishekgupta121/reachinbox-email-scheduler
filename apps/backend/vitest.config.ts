import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
    env: {
      NODE_ENV: "test",
      PORT: "4000",
      FRONTEND_URL: "http://localhost:3000",
      BACKEND_URL: "http://localhost:4000",
      DATABASE_URL: "postgresql://reachinbox:reachinbox@localhost:5432/reachinbox?schema=public",
      REDIS_HOST: "localhost",
      REDIS_PORT: "6379",
      REDIS_PASSWORD: "",
      ELASTICSEARCH_NODE: "http://localhost:9200",
      SESSION_SECRET: "test-session-secret-value",
      JWT_SECRET: "test-jwt-secret-value-32b",
      TOKEN_ENCRYPTION_KEY: "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
      ENABLE_DEV_AUTH: "true",
      ADMIN_USER: "admin",
      ADMIN_PASSWORD: "test-admin-password",
      WORKER_CONCURRENCY: "5",
      MIN_DELAY_BETWEEN_EMAILS_MS: "2000",
      MAX_EMAILS_PER_HOUR_PER_SENDER: "200",
    },
  },
});

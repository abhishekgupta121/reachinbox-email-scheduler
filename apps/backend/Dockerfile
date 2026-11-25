FROM node:22-slim

RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY package*.json ./
COPY apps/backend/package.json ./apps/backend/package.json
COPY apps/frontend/package.json ./apps/frontend/package.json

RUN npm install --workspace=backend --include-workspace-root

COPY apps/backend ./apps/backend

RUN npm run prisma:generate

ENV NODE_ENV=production

CMD ["sh", "-c", "npm run db:deploy && npm run start:backend"]

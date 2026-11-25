# ReachInbox Email Scheduler

A local-first email scheduling platform. Sign in, upload a recipient list, and schedule a campaign. PostgreSQL stores every email, BullMQ delayed jobs on Redis deliver them through Ethereal SMTP, and Elasticsearch indexes messages for search.

![Node](https://img.shields.io/badge/node-%3E%3D20-339933?logo=node.js&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?logo=typescript&logoColor=white)
![Next.js](https://img.shields.io/badge/Next.js-App_Router-000000?logo=next.js)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-16-4169E1?logo=postgresql&logoColor=white)
![Redis](https://img.shields.io/badge/Redis-7-DC382D?logo=redis&logoColor=white)
![Elasticsearch](https://img.shields.io/badge/Elasticsearch-8.15-005571?logo=elasticsearch&logoColor=white)

> **PostgreSQL is the source of truth.** A restart never resends mail already marked `SENT`.

---

## Table of contents

- [Features](#features)
- [Architecture](#architecture)
- [Tech stack](#tech-stack)
- [Quick start](#quick-start)
- [Configuration](#configuration)
- [Integrations](#integrations)
- [API reference](#api-reference)
- [How it works](#how-it-works)
- [Operations](#operations)
- [Deployment](#deployment)
- [Testing](#testing)
- [Known limitations](#known-limitations)

---

## Features

- **Scheduled delivery** with BullMQ delayed jobs that survive restarts (Redis AOF persistence)
- **Per-sender rate limiting**: hourly cap (default 200 per UTC hour) and minimum gap (default 2000 ms), enforced atomically with Redis Lua scripts
- **Overflow is delayed, never dropped**: mail over the cap moves to the next UTC hour
- **Idempotent scheduling**: replaying a request never creates duplicate campaigns or jobs
- **Restart recovery**: periodic reconciliation requeues missing jobs and repairs stuck rows
- **Slack alerts** when a sender hits its hourly cap (one per sender per hour)
- **Full-text search** over sent and scheduled mail via Elasticsearch, scoped to the signed-in user
- **Google OAuth 2.0** login, plus email/password and a development-only login
- **Bull Board** queue dashboard behind HTTP basic auth
- **Ethereal preview links** stored on every accepted message

## Architecture

```mermaid
flowchart LR
  Browser[Next.js dashboard] --> API[Express API]
  API --> PG[(PostgreSQL)]
  API --> Redis[(Redis)]
  API --> ES[(Elasticsearch)]
  Worker[BullMQ workers] --> Redis
  Worker --> PG
  Worker --> SMTP[Ethereal SMTP]
  Worker --> Slack[Slack API]
  Worker --> ES
```

The API and the worker are **separate processes**. The API writes rows and delayed jobs. The worker loads each row from PostgreSQL before sending. Redis runs with `appendonly yes` so delayed jobs survive restarts.

```
apps/frontend      Next.js dashboard
apps/backend       Express API, Prisma schema, BullMQ workers, tests
docker-compose.yml
.env.example
```

## Tech stack

| Layer | Technologies |
| --- | --- |
| Frontend | Next.js App Router, TypeScript, Tailwind, Radix UI, React Hook Form, Zod, TanStack Query, Axios |
| Backend | Express, TypeScript, Prisma, PostgreSQL, BullMQ, ioredis, Nodemailer, Elasticsearch, JWT cookies |
| Auth | Google OAuth 2.0, email/password, development-only login (disabled in production) |
| Integrations | Slack OAuth 2.0 (AES-256-GCM encrypted tokens), Bull Board |

## Quick start

**Prerequisites:** Node.js 20+, Docker (for PostgreSQL, Redis, Elasticsearch). A Google OAuth client and Slack app are optional.

```bash
cp .env.example .env
# Set real values for JWT_SECRET, SESSION_SECRET, and TOKEN_ENCRYPTION_KEY

npm install
npm run prisma:generate
npm run docker:up
npm run db:deploy -w backend
```

Then start three processes, one per terminal:

```bash
npm run dev:backend    # API
npm run dev:worker     # BullMQ workers
npm run dev:frontend   # Dashboard
```

| Service | URL |
| --- | --- |
| Dashboard | http://localhost:3000 |
| API | http://localhost:4000 |
| Health | http://localhost:4000/api/health |

> **Tip:** No Google credentials yet? Set `ENABLE_DEV_AUTH=true` and `NEXT_PUBLIC_ENABLE_DEV_AUTH=true` to log in with the dev form.

### Docker services

`docker compose up -d` starts:

| Service | Port | Notes |
| --- | --- | --- |
| PostgreSQL 16 | 5433 | user `reachinbox`, database `reachinbox` (mapped to container 5432) |
| Redis 7 | 6379 | AOF enabled |
| Elasticsearch 8.15 | 9200 | security disabled for local development |

## Configuration

Copy `.env.example` to `.env`. The API **refuses to start** if any of these is missing: `DATABASE_URL`, Redis settings (`REDIS_URL` or `REDIS_HOST`), `ELASTICSEARCH_NODE`, `JWT_SECRET`, `SESSION_SECRET`, `TOKEN_ENCRYPTION_KEY`.

| Variable | Purpose | Default |
| --- | --- | --- |
| `REDIS_URL` | Full Redis URI for managed cloud Redis (overrides `REDIS_HOST`/`PORT`/`PASSWORD`) | empty |
| `TOKEN_ENCRYPTION_KEY` | Encrypts Slack tokens and SMTP passwords. 64 hex chars or a 32-byte base64 key | required |
| `WORKER_CONCURRENCY` | Jobs one worker process runs at once | `5` |
| `MIN_DELAY_BETWEEN_EMAILS_MS` | Minimum gap between sends per sender | `2000` |
| `MAX_EMAILS_PER_HOUR_PER_SENDER` | Hourly cap per sender (UTC hour) | `200` |
| `ENABLE_DEV_AUTH` | Enables `POST /api/auth/dev-login` (ignored in production) | off |
| `NEXT_PUBLIC_ENABLE_DEV_AUTH` | Shows the dev login form | off |
| `ETHEREAL_HOST` / `PORT` / `USER` / `PASS` | SMTP account. Leave user and pass empty to auto-create a test account | empty |
| `SMTP_FROM_EMAIL` | Optional verified sender address override for production SMTP relays | empty |
| `GOOGLE_CLIENT_ID` / `SECRET` / `GOOGLE_CALLBACK_URL` | Google OAuth (optional) | empty |
| `SLACK_CLIENT_ID` / `SECRET` / `SLACK_REDIRECT_URI` | Slack OAuth (optional) | empty |
| `ADMIN_USER` / `ADMIN_PASSWORD` | Enables Bull Board at `/admin/queues` | empty (route is 404) |

> ⚠️ **`TOKEN_ENCRYPTION_KEY` must stay stable.** If it changes, stored Slack tokens and sender SMTP passwords can no longer be decrypted.

Google and Slack are optional. When unset, the API logs that they are disabled and their connect routes return `503`.

### Migrations

From `apps/backend`, with `DATABASE_URL` pointing at Postgres:

```bash
npx prisma migrate dev      # create and apply during development
npx prisma migrate deploy   # apply existing migrations
```

The root shortcut `npm run db:deploy` runs `prisma migrate deploy`.

## Integrations

### Google OAuth

1. In Google Cloud Console, create an OAuth client of type **Web application**.
2. Add the redirect URI `http://localhost:4000/api/auth/google/callback`.
3. Set `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, and `GOOGLE_CALLBACK_URL`.
4. Restart the API. The login page links to `GET /api/auth/google`.

The callback validates a signed `oauth_state` cookie against a single-use Redis value, exchanges the code, requires a verified email, upserts the user, and sets an HTTP-only `session` cookie. The first login also creates a default sender.

### Slack

1. Create a Slack app with bot scopes `chat:write`, `incoming-webhook`, and `channels:read`.
2. Set the redirect URL to `http://localhost:4000/api/integrations/slack/callback`.
3. Set `SLACK_CLIENT_ID`, `SLACK_CLIENT_SECRET`, and `SLACK_REDIRECT_URI`.
4. Click **Connect Slack** on the dashboard. Disconnecting deletes the stored row, and reconnecting needs no redeploy.

The access token and webhook URL are encrypted at rest. When a sender exhausts the current UTC hour, the worker posts:

```
⚠️ Email Rate Limit Reached
Sender: sender@example.com
Hourly Limit: 200
Window start (UTC): 2026-11-24T10:00:00Z
Pending emails have been delayed until the next available window.
```

A Redis `SET NX` key allows one notification per sender per hour. If Slack is not connected or the call fails, the email is still rescheduled and the failure is logged. A rejected Slack call releases the lock so a later email in that window can retry.

### Ethereal SMTP

Get an account at [ethereal.email](https://ethereal.email) and set the `ETHEREAL_*` variables, or leave user and password empty to create a test account on the first send. Open the logged preview URL (or the **Preview** link on a sent row) to read the message. A message is marked `SENT` only after SMTP returns a message id.

Senders may optionally store their own SMTP host, port, username, and (encrypted) password. Senders without SMTP settings use the shared Ethereal transport, with the sender name and address in the `From` header. Ethereal may rewrite `From` on the preview.

### Elasticsearch

The API creates the `reachinbox-emails` index if missing. Indexing runs on its own BullMQ queue after the database update, so a search outage never rolls back a successful send. Rows with `indexedAt` null are picked up by reconciliation.

```bash
npm run reindex    # full rebuild
```

List screens work from PostgreSQL even when Elasticsearch is down. Only the search box depends on it and shows an error state when unavailable.

## API reference

All errors use `{ "error": { "code", "message", "details" } }`. User routes require the session cookie or `Authorization: Bearer`.

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/api/auth/google` | Start Google OAuth |
| POST | `/api/auth/google` | Return the Google URL and set the state cookie |
| GET | `/api/auth/google/callback` | Finish Google login |
| GET | `/api/auth/me` | Current user |
| POST | `/api/auth/logout` | Clear the session cookie |
| POST | `/api/auth/register` | Sign up with email and password |
| POST | `/api/auth/login` | Log in with email and password |
| POST | `/api/auth/dev-login` | Development login when enabled |
| POST | `/api/campaigns` | Create and schedule a campaign |
| GET | `/api/campaigns` | List campaigns |
| GET | `/api/campaigns/:id` | Campaign plus status counts |
| POST | `/api/emails/schedule` | Schedule recipients (accepts `Idempotency-Key`) |
| GET | `/api/emails/scheduled` | Scheduled and processing mail |
| GET | `/api/emails/sent` | Sent and failed mail |
| GET | `/api/emails/search` | Elasticsearch query |
| GET | `/api/emails/stats` | Counts and queue depths |
| GET | `/api/emails/:id` | One owned email |
| DELETE | `/api/emails/:id` | Delete one owned scheduled/sent email |
| GET, POST | `/api/senders` | List or create senders |
| PATCH | `/api/senders/:id` | Update a sender you own |
| DELETE | `/api/senders/:id` | Delete a sender you own |
| GET | `/api/integrations/slack` | Connection status |
| GET | `/api/integrations/slack/connect` | Start Slack OAuth |
| GET | `/api/integrations/slack/callback` | Finish Slack OAuth |
| DELETE | `/api/integrations/slack` | Disconnect |
| GET | `/api/health` | Postgres, Redis, Elasticsearch |

### Schedule request

```json
{
  "subject": "Hello",
  "body": "Welcome aboard",
  "recipients": ["ada@example.com"],
  "startTime": "2027-06-01T12:00:00.000Z",
  "delayBetweenEmails": 2000,
  "hourlyLimit": 200,
  "senderId": "sender_id",
  "idempotencyKey": "optional-stable-key"
}
```

- **Effective delay** = max of the request, sender setting, and `MIN_DELAY_BETWEEN_EMAILS_MS`.
- **Effective hourly limit** = min of the request, sender setting, and `MAX_EMAILS_PER_HOUR_PER_SENDER`.
- Up to **5000 recipients** per request. Invalid addresses reject the request. Duplicates within a request are removed.
- List endpoints accept `page`, `pageSize` (max 100), `status`, `campaignId`, and `q`. `/api/emails/search` also accepts `scope` (`scheduled` or `sent`).

## How it works

### Rate limiting

Before SMTP, the worker runs a Redis Lua script on the key `rate:sender:{senderId}:hour:{utcHourStart}`. `INCR` plus the limit check is atomic across workers and processes, and a rejected attempt does not keep its increment.

When the hour is full, the job is moved with BullMQ `moveToDelayed` to the next UTC hour (plus a small offset from the recipient sequence to mostly preserve order). The row returns to `SCHEDULED` with an updated `scheduledAt`. The email is **never failed or dropped**.

Reservation rules:

- The slot is taken only when the worker is about to attempt SMTP.
- A retryable SMTP error releases the slot, so a retry never consumes two sends.
- A permanent SMTP failure keeps the slot, since an attempt was made.
- A crash between increment and release leaks that slot until the hour ends. The sender sends fewer than the limit, never more.
- The first rejection in a window records a `RateLimitEvent` and tries Slack once.

Public routes also use `express-rate-limit`, which is separate from the sender quota.

### Minimum delay

A second Lua script stores the last send-attempt time per sender. A worker that tries too soon receives the remaining milliseconds and delays the job. The gap is **per sender**, so five workers can send for five different senders simultaneously. `WORKER_CONCURRENCY` caps jobs per worker process, and there is no process-local counter. A global BullMQ limiter (1 job per 2000 ms) is deliberately not used because it would negate concurrency.

### Idempotency

Each email gets `sha256(userId + campaignKey + recipient)`. The BullMQ job id is `email-` plus that hash, and the database has a unique constraint on the key. Replaying a schedule request with the same `idempotencyKey` returns the existing campaign and enqueues only missing jobs. The worker treats `SENT`, or any row with a message id, as done.

### Restart recovery

On startup, and every two minutes via a BullMQ job scheduler (not cron, not `setInterval`), reconciliation inspects rows:

| Row state | Job state | Action |
| --- | --- | --- |
| `SENT`, `FAILED` | any | Never requeued |
| `SCHEDULED` | waiting, delayed, or active | Left alone |
| `SCHEDULED` | missing, completed, or failed | Requeued (completed/failed jobs removed first so the deterministic id can be reused) |
| `PROCESSING` | active | Left alone (BullMQ's stalled-job handler owns it) |
| `PROCESSING` | delayed or waiting | Reset to `SCHEDULED` |
| `PROCESSING` | none, lock stale | Reset to `SCHEDULED` and requeued |

Delayed jobs Redis still holds are not recreated, so future mail stays delayed. A duplicate send is possible only if SMTP accepted the message and the process died before the `SENT` update. The worker waits out a three-minute processing lock before retrying, and the SMTP timeout is 30 seconds.

### Retries and dead letters

- Automatic retries: **5 attempts** with exponential backoff.
- Permanent SMTP errors throw `UnrecoverableError` and mark the row `FAILED` immediately.
- `DelayedError` reschedules a job for rate limits and the inter-send gap **without burning an attempt**.
- Failed jobs stay in the failed set (`removeOnFail: false`), which acts as the dead-letter list.

## Operations

### Bull Board

`/admin/queues` is mounted only when both `ADMIN_USER` and `ADMIN_PASSWORD` are set. Sign in with HTTP basic auth to inspect waiting, active, delayed, completed, and failed jobs for the email, index, and maintenance queues. Without those variables the route returns 404.

### Troubleshooting

| Symptom | Likely cause |
| --- | --- |
| API exits on startup | A required env var is missing (see [Configuration](#configuration)) |
| Slack or Google connect returns 503 | Credentials not set; integration is disabled |
| Slack tokens or SMTP passwords fail to decrypt | `TOKEN_ENCRYPTION_KEY` changed |
| Search shows an error, lists still work | Elasticsearch is down; run `npm run reindex` after it recovers |
| Mail stays `SCHEDULED` | Worker is not running, or the sender hit its hourly cap |
| Dev login form missing | `NEXT_PUBLIC_ENABLE_DEV_AUTH` not set, or `NODE_ENV=production` |

## Deployment

Recommended cloud architecture (**Vercel** for frontend + **Railway / Render** for backend, worker, PostgreSQL, Redis + **Elastic Cloud / Bonsai** for Elasticsearch):

- **Frontend (`apps/frontend`) on Vercel**
  - Root Directory: `apps/frontend`
  - Environment variables: `NEXT_PUBLIC_API_URL=https://<your-backend-domain>`, `NEXT_PUBLIC_ENABLE_DEV_AUTH=false`
- **Backend API & Worker on Railway or Render**
  - Use `render.yaml` (Render Blueprint) or `apps/backend/Dockerfile` (Railway / Docker).
  - Build command: `npm install && npm run prisma:generate`
  - API start command: `npm run db:deploy && npm run start:backend` (health check: `/api/health`)
  - Worker start command: `npm run start:worker`
  - Required env vars on both services: `NODE_ENV=production`, `FRONTEND_URL`, `BACKEND_URL`, `DATABASE_URL`, `REDIS_URL`, `ELASTICSEARCH_NODE`, `ELASTICSEARCH_API_KEY` (or `ELASTICSEARCH_USERNAME` + `ELASTICSEARCH_PASSWORD`), `SESSION_SECRET`, `JWT_SECRET`, `TOKEN_ENCRYPTION_KEY`, `ETHEREAL_*`, `ADMIN_USER`, `ADMIN_PASSWORD`.
- **OAuth Redirect URIs**
  - Google Cloud Console: `https://<your-backend-domain>/api/auth/google/callback`
  - Slack App settings: `https://<your-backend-domain>/api/integrations/slack/callback`

## Testing

```bash
npm test
npm run typecheck
```

Backend tests cover slot planning, recipient parsing, idempotent scheduling, reconciliation decisions, the Redis reservation scripts, Slack notification text and dedupe, Google code exchange, session cookies, and SMTP error classification. The Redis Lua test runs only when Redis is listening on `127.0.0.1:6379`. Frontend tests cover CSV parsing, compose validation, and scheduled/sent table states.

## Known limitations

- **SMTP has no idempotency key.** A crash after the server accepts the message and before PostgreSQL stores `messageId` can send a duplicate on recovery.
- A crashed worker can leak one hourly slot. The cap is never exceeded.
- Ethereal is a test inbox, not a production delivery provider, and may rewrite `From`.
- Elasticsearch security is off in Docker Compose. Add credentials before any shared deployment.
- The dev login is not Google. It exists so the dashboard can be exercised before OAuth credentials exist.
- Reconciliation scans up to 1000 scheduled and 500 processing rows per pass. Larger backlogs drain over subsequent passes.
- Campaign status is `COMPLETED` when nothing is pending, even if some rows failed. It is `FAILED` only when every row failed.

import { Router } from "express";
import { devLogin, googleCallback, googleStart, login, logout, me, providers, register } from "../controllers/auth.controller";
import { createCampaign, getCampaign, listCampaigns } from "../controllers/campaign.controller";
import { deleteEmail, emailById, scheduleEmails, scheduledEmails, search, sentEmails, stats } from "../controllers/email.controller";
import { health } from "../controllers/health.controller";
import { createSender, deleteSender, listSenders, updateSender } from "../controllers/sender.controller";
import { slackCallback, slackConnect, slackDisconnect, slackStatus } from "../controllers/slack.controller";
import { optionalUser, requireUser } from "../middleware/auth";
import { authRateLimit, scheduleRateLimit } from "../middleware/rateLimit";
import { asyncHandler, validateBody, validateQuery } from "../middleware/validate";
import {
  createSenderSchema,
  devLoginSchema,
  listQuerySchema,
  loginSchema,
  registerSchema,
  scheduleSchema,
  searchQuerySchema,
  updateSenderSchema,
} from "../validation/schemas";

export const apiRouter = Router();

apiRouter.get("/health", asyncHandler(health));
apiRouter.get("/auth/providers", providers);
apiRouter.get("/auth/google", authRateLimit, asyncHandler(googleStart));
apiRouter.post("/auth/google", authRateLimit, asyncHandler(googleStart));
apiRouter.get("/auth/google/callback", asyncHandler(googleCallback));
apiRouter.post("/auth/register", authRateLimit, validateBody(registerSchema), asyncHandler(register));
apiRouter.post("/auth/login", authRateLimit, validateBody(loginSchema), asyncHandler(login));
apiRouter.post("/auth/dev-login", authRateLimit, validateBody(devLoginSchema), asyncHandler(devLogin));
apiRouter.get("/auth/me", requireUser, asyncHandler(me));
apiRouter.post("/auth/logout", requireUser, asyncHandler(logout));

apiRouter.post(
  "/campaigns",
  requireUser,
  scheduleRateLimit,
  validateBody(scheduleSchema),
  asyncHandler(createCampaign),
);
apiRouter.get("/campaigns", requireUser, validateQuery(listQuerySchema), asyncHandler(listCampaigns));
apiRouter.get("/campaigns/:id", requireUser, asyncHandler(getCampaign));

apiRouter.post(
  "/emails/schedule",
  requireUser,
  scheduleRateLimit,
  validateBody(scheduleSchema),
  asyncHandler(scheduleEmails),
);
apiRouter.get("/emails/scheduled", requireUser, validateQuery(listQuerySchema), asyncHandler(scheduledEmails));
apiRouter.get("/emails/sent", requireUser, validateQuery(listQuerySchema), asyncHandler(sentEmails));
apiRouter.get("/emails/search", requireUser, validateQuery(searchQuerySchema), asyncHandler(search));
apiRouter.get("/emails/stats", requireUser, asyncHandler(stats));
apiRouter.get("/emails/:id", requireUser, asyncHandler(emailById));
apiRouter.delete("/emails/:id", requireUser, asyncHandler(deleteEmail));

apiRouter.get("/senders", requireUser, asyncHandler(listSenders));
apiRouter.post("/senders", requireUser, validateBody(createSenderSchema), asyncHandler(createSender));
apiRouter.patch("/senders/:id", requireUser, validateBody(updateSenderSchema), asyncHandler(updateSender));
apiRouter.delete("/senders/:id", requireUser, asyncHandler(deleteSender));

apiRouter.get("/integrations/slack", requireUser, asyncHandler(slackStatus));
apiRouter.get("/integrations/slack/connect", requireUser, asyncHandler(slackConnect));
apiRouter.get("/integrations/slack/callback", optionalUser, asyncHandler(slackCallback));
apiRouter.delete("/integrations/slack", requireUser, asyncHandler(slackDisconnect));

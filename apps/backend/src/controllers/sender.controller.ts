import type { Prisma } from "@prisma/client";
import type { Request, Response } from "express";
import { getEnv } from "../config/env";
import { prisma } from "../lib/prisma";
import { AppError } from "../lib/errors";
import { encryptString, parseEncryptionKey } from "../lib/crypto";
import { ensureDefaultSender } from "../services/user.service";

export async function listSenders(req: Request, res: Response) {
  let senders = await prisma.emailSender.findMany({
    where: { userId: req.user!.id },
    orderBy: { createdAt: "asc" },
  });
  if (senders.length === 0) {
    const user = await prisma.user.findUnique({ where: { id: req.user!.id } });
    if (user) {
      await ensureDefaultSender(prisma, user.id, user.email, user.name);
      senders = await prisma.emailSender.findMany({
        where: { userId: req.user!.id },
        orderBy: { createdAt: "asc" },
      });
    }
  }
  res.json({ data: senders.map(presentSender) });
}

export async function createSender(req: Request, res: Response) {
  const body = req.body as SenderBody;
  const env = getEnv();
  try {
    const sender = await prisma.emailSender.create({
      data: {
        userId: req.user!.id,
        email: body.email.toLowerCase(),
        name: body.name,
        hourlyLimit: body.hourlyLimit ?? env.MAX_EMAILS_PER_HOUR_PER_SENDER,
        minimumDelay: body.minimumDelay ?? env.MIN_DELAY_BETWEEN_EMAILS_MS,
        smtpHost: body.smtpHost,
        smtpPort: body.smtpPort,
        smtpUser: body.smtpUser,
        smtpPass: body.smtpPass ? encryptSecret(body.smtpPass) : undefined,
      },
    });
    res.status(201).json({ sender: presentSender(sender) });
  } catch (error) {
    if (isUnique(error)) {
      throw new AppError("SENDER_EXISTS", 409, "A sender with that email already exists");
    }
    throw error;
  }
}

export async function updateSender(req: Request, res: Response) {
  const body = req.body as Partial<SenderBody>;
  const existing = await prisma.emailSender.findFirst({
    where: { id: req.params.id, userId: req.user!.id },
  });
  if (!existing) throw new AppError("SENDER_NOT_FOUND", 404, "Sender was not found");

  const data: Prisma.EmailSenderUpdateInput = {};
  if (body.email) data.email = body.email.toLowerCase();
  if (body.name) data.name = body.name;
  if (body.hourlyLimit !== undefined) data.hourlyLimit = body.hourlyLimit;
  if (body.minimumDelay !== undefined) data.minimumDelay = body.minimumDelay;
  if (body.smtpHost !== undefined) data.smtpHost = body.smtpHost;
  if (body.smtpPort !== undefined) data.smtpPort = body.smtpPort;
  if (body.smtpUser !== undefined) data.smtpUser = body.smtpUser;
  if (body.smtpPass) data.smtpPass = encryptSecret(body.smtpPass);

  try {
    const sender = await prisma.emailSender.update({ where: { id: existing.id }, data });
    res.json({ sender: presentSender(sender) });
  } catch (error) {
    if (isUnique(error)) throw new AppError("SENDER_EXISTS", 409, "A sender with that email already exists");
    throw error;
  }
}

export async function deleteSender(req: Request, res: Response) {
  const existing = await prisma.emailSender.findFirst({
    where: { id: req.params.id, userId: req.user!.id },
  });
  if (!existing) throw new AppError("SENDER_NOT_FOUND", 404, "Sender was not found");

  const pending = await prisma.scheduledEmail.count({
    where: {
      senderId: existing.id,
      userId: req.user!.id,
      status: { in: ["SCHEDULED", "PROCESSING"] },
    },
  });
  if (pending > 0) {
    throw new AppError(
      "SENDER_IN_USE",
      409,
      "Cannot delete a sender that still has scheduled or processing emails",
    );
  }

  await prisma.$transaction([
    prisma.scheduledEmail.deleteMany({
      where: { senderId: existing.id, userId: req.user!.id },
    }),
    prisma.emailSender.delete({ where: { id: existing.id } }),
  ]);

  res.json({ deleted: true });
}

type SenderBody = {
  email: string;
  name: string;
  hourlyLimit?: number;
  minimumDelay?: number;
  smtpHost?: string;
  smtpPort?: number;
  smtpUser?: string;
  smtpPass?: string;
};

function presentSender(sender: {
  id: string;
  email: string;
  name: string;
  smtpHost: string | null;
  smtpPort: number | null;
  smtpUser: string | null;
  smtpPass: string | null;
  hourlyLimit: number;
  minimumDelay: number;
  createdAt: Date;
}) {
  return {
    id: sender.id,
    email: sender.email,
    name: sender.name,
    smtpHost: sender.smtpHost,
    smtpPort: sender.smtpPort,
    smtpUser: sender.smtpUser,
    hasSmtpPassword: Boolean(sender.smtpPass),
    hourlyLimit: sender.hourlyLimit,
    minimumDelay: sender.minimumDelay,
    createdAt: sender.createdAt.toISOString(),
  };
}

function encryptSecret(value: string) {
  const env = getEnv();
  return encryptString(value, parseEncryptionKey(env.TOKEN_ENCRYPTION_KEY));
}

function isUnique(error: unknown) {
  return typeof error === "object" && error !== null && "code" in error && (error as { code?: string }).code === "P2002";
}

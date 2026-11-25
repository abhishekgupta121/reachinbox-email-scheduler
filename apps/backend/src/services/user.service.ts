import type { PrismaClient } from "@prisma/client";
import { getEnv } from "../config/env";

export async function upsertUser(
  prisma: PrismaClient,
  input: { email: string; name: string | null; avatar: string | null; googleId: string | null },
) {
  const email = input.email.toLowerCase();
  const existingByGoogle = input.googleId
    ? await prisma.user.findUnique({ where: { googleId: input.googleId } })
    : null;
  const existingByEmail = existingByGoogle
    ? null
    : await prisma.user.findUnique({ where: { email } });

  const user = existingByGoogle
    ? await prisma.user.update({
        where: { id: existingByGoogle.id },
        data: { email, name: input.name, avatar: input.avatar },
      })
    : existingByEmail
      ? await prisma.user.update({
          where: { id: existingByEmail.id },
          data: {
            name: input.name ?? existingByEmail.name,
            avatar: input.avatar ?? existingByEmail.avatar,
            googleId: input.googleId ?? existingByEmail.googleId,
          },
        })
      : await prisma.user.create({
          data: {
            email,
            name: input.name,
            avatar: input.avatar,
            googleId: input.googleId,
          },
        });

  await ensureDefaultSender(prisma, user.id, user.email, user.name);
  return user;
}

export async function ensureDefaultSender(
  prisma: PrismaClient,
  userId: string,
  email: string,
  name: string | null,
) {
  const env = getEnv();
  const existing = await prisma.emailSender.findFirst({ where: { userId } });
  if (existing) return existing;
  return prisma.emailSender.create({
    data: {
      userId,
      email,
      name: name || email,
      hourlyLimit: env.MAX_EMAILS_PER_HOUR_PER_SENDER,
      minimumDelay: env.MIN_DELAY_BETWEEN_EMAILS_MS,
    },
  });
}

export function publicUser(user: {
  id: string;
  name: string | null;
  email: string;
  avatar: string | null;
  createdAt: Date;
}) {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    avatar: user.avatar,
    createdAt: user.createdAt.toISOString(),
  };
}

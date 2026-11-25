import type { User } from "@prisma/client";

declare global {
  namespace Express {
    interface Request {
      user?: { id: string; email: string; name: string | null };
    }
  }
}

export type AuthenticatedUser = Pick<User, "id" | "email"> & { name: string | null };

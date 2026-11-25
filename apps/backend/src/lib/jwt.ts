import jwt from "jsonwebtoken";
import { getEnv } from "../config/env";

export type SessionClaims = {
  sub: string;
  email: string;
  name: string | null;
};

export function signSession(claims: SessionClaims): string {
  const env = getEnv();
  return jwt.sign(
    { email: claims.email, name: claims.name },
    env.JWT_SECRET,
    { subject: claims.sub, expiresIn: "7d" },
  );
}

export function verifySession(token: string): SessionClaims {
  const env = getEnv();
  const decoded = jwt.verify(token, env.JWT_SECRET);
  if (typeof decoded === "string" || !decoded.sub || typeof decoded.email !== "string") {
    throw new Error("Invalid session token");
  }
  return {
    sub: decoded.sub,
    email: decoded.email,
    name: typeof decoded.name === "string" ? decoded.name : null,
  };
}

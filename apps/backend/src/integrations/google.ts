import { randomBytes, timingSafeEqual } from "crypto";
import type { RedisLike } from "../config/redis";

const GOOGLE_AUTH = "https://accounts.google.com/o/oauth2/v2/auth";
const GOOGLE_TOKEN = "https://oauth2.googleapis.com/token";
const GOOGLE_USERINFO = "https://www.googleapis.com/oauth2/v3/userinfo";

export type GoogleProfile = {
  sub: string;
  email: string;
  name: string | null;
  picture: string | null;
  emailVerified: boolean;
};

export function buildGoogleAuthUrl(input: {
  clientId: string;
  redirectUri: string;
  state: string;
}): string {
  const url = new URL(GOOGLE_AUTH);
  url.searchParams.set("client_id", input.clientId);
  url.searchParams.set("redirect_uri", input.redirectUri);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", "openid email profile");
  url.searchParams.set("state", input.state);
  url.searchParams.set("access_type", "online");
  url.searchParams.set("prompt", "select_account");
  return url.toString();
}

export function createOAuthState(): string {
  return randomBytes(24).toString("hex");
}

export function oauthStateKey(provider: "google" | "slack", state: string) {
  return `oauth:${provider}:${state}`;
}

export async function saveOAuthState(
  redis: RedisLike,
  provider: "google" | "slack",
  state: string,
  value: string,
) {
  await redis.set(oauthStateKey(provider, state), value, "EX", 600);
}

export async function consumeOAuthState(
  redis: RedisLike,
  provider: "google" | "slack",
  state: string,
): Promise<string | null> {
  const key = oauthStateKey(provider, state);
  const value = await redis.get(key);
  if (value) await redis.del(key);
  return value;
}

export function statesMatch(left: string | undefined, right: string | undefined): boolean {
  if (!left || !right) return false;
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

export async function exchangeGoogleCode(input: {
  code: string;
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  fetchImpl?: typeof fetch;
}): Promise<GoogleProfile> {
  const fetchImpl = input.fetchImpl ?? fetch;
  const body = new URLSearchParams({
    code: input.code,
    client_id: input.clientId,
    client_secret: input.clientSecret,
    redirect_uri: input.redirectUri,
    grant_type: "authorization_code",
  });
  const tokenResponse = await fetchImpl(GOOGLE_TOKEN, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
  });
  if (!tokenResponse.ok) {
    throw new Error(`Google token exchange failed (${tokenResponse.status})`);
  }
  const tokenJson = (await tokenResponse.json()) as { access_token?: string };
  if (!tokenJson.access_token) {
    throw new Error("Google token response did not include an access token");
  }

  const profileResponse = await fetchImpl(GOOGLE_USERINFO, {
    headers: { Authorization: `Bearer ${tokenJson.access_token}` },
  });
  if (!profileResponse.ok) {
    throw new Error(`Google userinfo failed (${profileResponse.status})`);
  }
  const profile = (await profileResponse.json()) as {
    sub?: string;
    email?: string;
    name?: string;
    picture?: string;
    email_verified?: boolean;
  };
  if (!profile.sub || !profile.email) {
    throw new Error("Google profile is missing a subject or email");
  }
  return {
    sub: profile.sub,
    email: profile.email.toLowerCase(),
    name: profile.name ?? null,
    picture: profile.picture ?? null,
    emailVerified: Boolean(profile.email_verified),
  };
}

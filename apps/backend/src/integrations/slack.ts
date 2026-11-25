const SLACK_AUTHORIZE = "https://slack.com/oauth/v2/authorize";
const SLACK_ACCESS = "https://slack.com/api/oauth.v2.access";
const SLACK_POST = "https://slack.com/api/chat.postMessage";

export type SlackOAuthResult = {
  accessToken: string;
  teamId: string | null;
  teamName: string | null;
  botUserId: string | null;
  webhookUrl: string | null;
  channel: string | null;
  channelId: string | null;
};

export function buildSlackAuthUrl(input: {
  clientId: string;
  redirectUri: string;
  state: string;
}): string {
  const url = new URL(SLACK_AUTHORIZE);
  url.searchParams.set("client_id", input.clientId);
  url.searchParams.set("scope", "chat:write,incoming-webhook,channels:read");
  url.searchParams.set("redirect_uri", input.redirectUri);
  url.searchParams.set("state", input.state);
  return url.toString();
}

export async function exchangeSlackCode(input: {
  code: string;
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  fetchImpl?: typeof fetch;
}): Promise<SlackOAuthResult> {
  const fetchImpl = input.fetchImpl ?? fetch;
  const body = new URLSearchParams({
    code: input.code,
    client_id: input.clientId,
    client_secret: input.clientSecret,
    redirect_uri: input.redirectUri,
  });
  const response = await fetchImpl(SLACK_ACCESS, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
  });
  const json = (await response.json()) as {
    ok?: boolean;
    error?: string;
    access_token?: string;
    bot_user_id?: string;
    team?: { id?: string; name?: string };
    incoming_webhook?: { url?: string; channel?: string; channel_id?: string };
  };
  if (!response.ok || !json.ok || !json.access_token) {
    throw new Error(`Slack OAuth failed: ${json.error ?? response.status}`);
  }
  return {
    accessToken: json.access_token,
    teamId: json.team?.id ?? null,
    teamName: json.team?.name ?? null,
    botUserId: json.bot_user_id ?? null,
    webhookUrl: json.incoming_webhook?.url ?? null,
    channel: json.incoming_webhook?.channel ?? null,
    channelId: json.incoming_webhook?.channel_id ?? null,
  };
}

export function buildRateLimitMessage(input: {
  senderEmail: string;
  senderName?: string | null;
  hourlyLimit: number;
  minimumDelayMs?: number;
  windowStart: Date;
}) {
  const windowLabel = input.windowStart.toISOString().replace(".000Z", "Z");
  const senderLabel =
    input.senderName && input.senderName !== input.senderEmail
      ? `${input.senderName} <${input.senderEmail}>`
      : input.senderEmail;
  const lines = [
    "⚠️ Email Rate Limit Reached",
    `Sender: ${senderLabel}`,
    `Hourly Limit: ${input.hourlyLimit} emails/hour`,
  ];
  if (input.minimumDelayMs !== undefined) {
    lines.push(`Minimum Delay: ${input.minimumDelayMs}ms`);
  }
  lines.push(
    `Window start (UTC): ${windowLabel}`,
    "Pending emails have been delayed until the next available window.",
  );
  return lines.join("\n");
}

export async function postSlackNotification(input: {
  accessToken: string;
  webhookUrl?: string | null;
  channel?: string | null;
  text: string;
  fetchImpl?: typeof fetch;
}): Promise<boolean> {
  const fetchImpl = input.fetchImpl ?? fetch;
  if (input.webhookUrl) {
    const response = await fetchImpl(input.webhookUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text: input.text }),
    });
    return response.ok;
  }
  if (!input.channel) return false;
  const response = await fetchImpl(SLACK_POST, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${input.accessToken}`,
      "Content-Type": "application/json; charset=utf-8",
    },
    body: JSON.stringify({ channel: input.channel, text: input.text }),
  });
  if (!response.ok) return false;
  const json = (await response.json()) as { ok?: boolean };
  return Boolean(json.ok);
}

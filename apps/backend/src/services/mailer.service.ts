import nodemailer, { type Transporter } from "nodemailer";
import type { EmailSender } from "@prisma/client";
import { getEnv } from "../config/env";
import { logger } from "../config/logger";
import { decryptString, parseEncryptionKey } from "../lib/crypto";

export type SendResult = {
  messageId: string;
  previewUrl: string | null;
};

let cachedTransporter: Transporter | null = null;
let cachedAccountUser: string | null = null;

export async function getEtherealTransporter(): Promise<Transporter> {
  if (cachedTransporter) return cachedTransporter;
  const env = getEnv();
  let user = env.ETHEREAL_USER;
  let pass = env.ETHEREAL_PASS;

  if (!user || !pass) {
    const account = await nodemailer.createTestAccount();
    user = account.user;
    pass = account.pass;
    logger.info(
      { etherealUser: user },
      "Created an Ethereal test account because ETHEREAL_USER/ETHEREAL_PASS are not set. Preview URLs are logged after each send.",
    );
  }

  cachedAccountUser = user;
  cachedTransporter = nodemailer.createTransport({
    host: env.ETHEREAL_HOST,
    port: env.ETHEREAL_PORT,
    secure: env.ETHEREAL_PORT === 465,
    auth: { user, pass },
    connectionTimeout: env.SMTP_TIMEOUT_MS,
    socketTimeout: env.SMTP_TIMEOUT_MS,
  });
  return cachedTransporter;
}

async function transporterForSender(sender: EmailSender): Promise<{
  transporter: Transporter;
  from: string;
}> {
  const from = `"${sender.name.replace(/"/g, "")}" <${sender.email}>`;
  if (sender.smtpHost && sender.smtpUser && sender.smtpPass) {
    const env = getEnv();
    const password = decryptString(sender.smtpPass, parseEncryptionKey(env.TOKEN_ENCRYPTION_KEY));
    const transporter = nodemailer.createTransport({
      host: sender.smtpHost,
      port: sender.smtpPort ?? 587,
      secure: (sender.smtpPort ?? 587) === 465,
      auth: { user: sender.smtpUser, pass: password },
      connectionTimeout: env.SMTP_TIMEOUT_MS,
      socketTimeout: env.SMTP_TIMEOUT_MS,
    });
    return { transporter, from };
  }
  return { transporter: await getEtherealTransporter(), from };
}

export type EmailAttachmentInput = {
  filename: string;
  contentType: string;
  contentBase64: string;
  size?: number;
};

export async function sendViaBrevoApi(
  input: {
    sender: Pick<EmailSender, "email" | "name">;
    to: string;
    subject: string;
    body: string;
    attachments?: EmailAttachmentInput[];
  },
  options: {
    apiKey: string;
    fromEmail?: string;
    timeoutMs?: number;
    fetchImpl?: typeof fetch;
  },
): Promise<SendResult> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const senderEmail = options.fromEmail?.trim() || input.sender.email;
  const response = await fetchImpl("https://api.brevo.com/v3/smtp/email", {
    method: "POST",
    headers: {
      "api-key": options.apiKey,
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify({
      sender: { name: input.sender.name, email: senderEmail },
      replyTo: { name: input.sender.name, email: input.sender.email },
      to: [{ email: input.to }],
      subject: input.subject,
      textContent: input.body,
      htmlContent: textToHtml(input.body),
      ...(input.attachments && input.attachments.length > 0
        ? {
            attachment: input.attachments.map((file) => ({
              name: file.filename,
              content: file.contentBase64,
            })),
          }
        : {}),
    }),
    signal: AbortSignal.timeout(options.timeoutMs ?? 30_000),
  });

  if (!response.ok) {
    const errorText = await response.text().catch(() => "");
    let message = `Brevo API error (${response.status})`;
    try {
      const parsed = JSON.parse(errorText) as { message?: string; code?: string };
      if (parsed.message) message = `Brevo API error (${response.status}): ${parsed.message}`;
    } catch {
      if (errorText) message = `Brevo API error (${response.status}): ${errorText.slice(0, 200)}`;
    }
    const err = Object.assign(new Error(message), {
      responseCode: response.status === 400 ? 550 : 451,
      response: errorText,
    });
    throw err;
  }

  const data = (await response.json()) as { messageId?: string };
  if (!data.messageId) {
    throw new Error("Brevo API accepted the request but did not return a message id");
  }

  logger.info(
    {
      to: input.to,
      from: senderEmail,
      messageId: data.messageId,
      transport: "brevo-api",
    },
    "Email accepted by Brevo HTTP API",
  );

  return { messageId: data.messageId, previewUrl: null };
}

export async function sendEmail(input: {
  sender: EmailSender;
  to: string;
  subject: string;
  body: string;
  attachments?: EmailAttachmentInput[];
}): Promise<SendResult> {
  const env = getEnv();
  const hasCustomSenderSmtp = Boolean(
    input.sender.smtpHost && input.sender.smtpUser && input.sender.smtpPass,
  );
  if (env.BREVO_API_KEY && !hasCustomSenderSmtp) {
    return sendViaBrevoApi(input, {
      apiKey: env.BREVO_API_KEY,
      fromEmail: env.SMTP_FROM_EMAIL,
      timeoutMs: env.SMTP_TIMEOUT_MS,
    });
  }

  const { transporter, from } = await transporterForSender(input.sender);
  const info = await transporter.sendMail({
    from: !hasCustomSenderSmtp && env.SMTP_FROM_EMAIL
      ? `"${input.sender.name.replace(/"/g, "")}" <${env.SMTP_FROM_EMAIL}>`
      : from,
    ...(!hasCustomSenderSmtp && env.SMTP_FROM_EMAIL
      ? { replyTo: `"${input.sender.name.replace(/"/g, "")}" <${input.sender.email}>` }
      : {}),
    to: input.to,
    subject: input.subject,
    text: input.body,
    html: textToHtml(input.body),
    attachments: input.attachments?.map((file) => ({
      filename: file.filename,
      contentType: file.contentType,
      content: Buffer.from(file.contentBase64, "base64"),
    })),
  });

  if (!info.messageId) {
    throw new Error("SMTP accepted the connection but did not return a message id");
  }

  const previewUrl = nodemailer.getTestMessageUrl(info) || null;
  logger.info(
    {
      to: input.to,
      from: input.sender.email,
      messageId: info.messageId,
      previewUrl,
      etherealUser: cachedAccountUser,
    },
    "Email accepted by SMTP",
  );

  return { messageId: info.messageId, previewUrl };
}

export function classifySmtpError(error: unknown): { permanent: boolean; message: string } {
  const message = error instanceof Error ? error.message : "Unknown SMTP error";
  const code = typeof error === "object" && error && "responseCode" in error
    ? Number((error as { responseCode?: number }).responseCode)
    : undefined;
  const response = typeof error === "object" && error && "response" in error
    ? String((error as { response?: string }).response)
    : "";
  const permanent =
    code !== undefined && code >= 500
      ? true
      : /invalid recipient|mailbox unavailable|user unknown|recipient address rejected/i.test(
        `${message} ${response}`,
      );
  return { permanent, message: message.slice(0, 500) };
}

function textToHtml(body: string): string {
  const escaped = body
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
  return `<div>${escaped.replace(/\n/g, "<br/>")}</div>`;
}

export function resetMailerCache() {
  cachedTransporter = null;
  cachedAccountUser = null;
}

import { randomUUID } from "node:crypto";

export const statementSender = "oceanvacationsmb@gmail.com";

export function gmailConfigured() {
  return Boolean(process.env.GMAIL_CLIENT_ID && process.env.GMAIL_CLIENT_SECRET && process.env.GMAIL_REFRESH_TOKEN);
}

export async function gmailAccessToken() {
  if (!gmailConfigured()) throw Object.assign(new Error("Gmail OAuth is not configured."), { status: 503 });
  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    body: new URLSearchParams({
      client_id: process.env.GMAIL_CLIENT_ID!,
      client_secret: process.env.GMAIL_CLIENT_SECRET!,
      refresh_token: process.env.GMAIL_REFRESH_TOKEN!,
      grant_type: "refresh_token"
    }),
    signal: AbortSignal.timeout(15_000)
  });
  const payload = await response.json();
  if (!response.ok || typeof payload.access_token !== "string") throw new Error("Gmail authorization failed. Check the backend OAuth credentials.");
  return payload.access_token as string;
}

export function validStatementEmail(value: string) {
  return /^[\w.!#$%&'*+\/=?^`{|}~-]+@[a-z\d.-]+\.[a-z]{2,}$/i.test(value);
}

export function ownerRequestMime(input: { subject: string; message: string; replyTo?: string }) {
  return plainMessageMime({ ...input, to: statementSender });
}

export type EmailAttachment = { filename: string; contentType: string; bytes: Uint8Array };

function wrappedBase64(value: Uint8Array) {
  return Buffer.from(value).toString("base64").match(/.{1,76}/g)?.join("\r\n") || "";
}

export function plainMessageMime(input: {
  to: string; subject: string; message: string; replyTo?: string; attachments?: EmailAttachment[];
}) {
  if (!validStatementEmail(input.to) || /[\r\n]/.test(input.to)) throw new Error("Invalid recipient email address.");
  const replyTo = input.replyTo?.trim() || "";
  const subject = Buffer.from(input.subject.replace(/[\r\n]/g, " ")).toString("base64");
  const headers = [
    `From: Ocean Vacations <${statementSender}>`,
    `To: ${input.to}`,
    ...(validStatementEmail(replyTo) ? [`Reply-To: ${replyTo}`] : []),
    `Subject: =?UTF-8?B?${subject}?=`,
    "MIME-Version: 1.0"
  ];
  const body = [
    'Content-Type: text/plain; charset="UTF-8"',
    "Content-Transfer-Encoding: base64",
    "",
    wrappedBase64(Buffer.from(input.message))
  ];
  if (!input.attachments?.length) return [...headers, ...body].join("\r\n");

  const boundary = randomUUID();
  const attachments = input.attachments.flatMap(({ filename, contentType, bytes }) => {
    const safeName = filename.replace(/[\x00-\x1f\x7f"\\/]/g, "-").slice(0, 180) || "attachment";
    const fallback = safeName.replace(/[^a-zA-Z0-9._ -]/g, "-");
    const encodedName = encodeURIComponent(safeName).replace(/['()*]/g, (value) => `%${value.charCodeAt(0).toString(16)}`);
    const type = /^(?:application\/pdf|image\/(?:png|jpeg|gif|webp|tiff|bmp|heic))$/.test(contentType)
      ? contentType : "application/octet-stream";
    return [
      `--${boundary}`, `Content-Type: ${type}`,
      `Content-Disposition: attachment; filename="${fallback}"; filename*=UTF-8''${encodedName}`,
      "Content-Transfer-Encoding: base64", "", wrappedBase64(bytes)
    ];
  });
  return [
    ...headers, `Content-Type: multipart/mixed; boundary="${boundary}"`, "",
    `--${boundary}`, ...body, ...attachments, `--${boundary}--`, ""
  ].join("\r\n");
}

export function statementMime(input: { to: string; subject: string; message: string; pdf: Uint8Array; filename: string }) {
  if (!validStatementEmail(input.to)) throw new Error("Invalid recipient email address.");
  const boundary = randomUUID();
  const base64 = (value: Uint8Array) => Buffer.from(value).toString("base64").match(/.{1,76}/g)?.join("\r\n") || "";
  const subject = Buffer.from(input.subject.replace(/[\r\n]/g, " ")).toString("base64");
  const filename = input.filename.replace(/[^a-zA-Z0-9.-]/g, "-");
  return [
    `From: Ocean Vacations <${statementSender}>`, `Reply-To: ${statementSender}`, `To: ${input.to}`,
    `Subject: =?UTF-8?B?${subject}?=`, "MIME-Version: 1.0",
    `Content-Type: multipart/mixed; boundary="${boundary}"`, "",
    `--${boundary}`, 'Content-Type: text/plain; charset="UTF-8"', "Content-Transfer-Encoding: base64", "",
    base64(Buffer.from(input.message)), `--${boundary}`, "Content-Type: application/pdf",
    `Content-Disposition: attachment; filename="${filename}"`, "Content-Transfer-Encoding: base64", "",
    base64(input.pdf), `--${boundary}--`, ""
  ].join("\r\n");
}

export async function createStatementDraft(mime: string) {
  const token = await gmailAccessToken();
  const response = await fetch(`https://gmail.googleapis.com/gmail/v1/users/${encodeURIComponent(statementSender)}/drafts`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ message: { raw: Buffer.from(mime).toString("base64url") } }),
    signal: AbortSignal.timeout(25_000)
  });
  if (!response.ok) throw Object.assign(new Error(response.status === 403
    ? "Gmail draft access is missing. Connect Gmail with permission to create drafts (gmail.compose)."
    : "Gmail could not create the draft."), { status: 502 });
}

export async function sendStatementMime(token: string, mime: string) {
  const response = await fetch(`https://gmail.googleapis.com/gmail/v1/users/${encodeURIComponent(statementSender)}/messages/send`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ raw: Buffer.from(mime).toString("base64url") }),
    signal: AbortSignal.timeout(25_000)
  });
  if (response.status >= 500) throw new Error("Gmail delivery could not be confirmed.");
  if (!response.ok) return { error: `Gmail rejected this email (HTTP ${response.status}).` } as const;
  const result = await response.json();
  if (typeof result.id !== "string") throw new Error("Gmail delivery could not be confirmed.");
  return { messageId: result.id as string } as const;
}

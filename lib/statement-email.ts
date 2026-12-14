import { statementMime, statementSender } from "./gmail-statement-delivery";

export function liveDeliveryEnabled(mode = process.env.GMAIL_STATEMENT_MODE, environment = process.env.VERCEL_ENV) {
  return mode === "live" && environment !== "preview";
}

export function deliveryMime(draft: { subject: string; message: string }, shareUrl: string,
  pdf: Uint8Array, filename: string, destination: { test: true } | { test: false; email: string }) {
  return statementMime({
    subject: (destination.test ? "[TEST] " : "") + draft.subject,
    message: draft.message + "\n\nView statement online: " + shareUrl,
    to: destination.test ? statementSender : destination.email,
    pdf, filename
  });
}

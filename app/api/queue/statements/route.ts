import { handleCallback } from "@vercel/queue";
import { runScheduled } from "@/lib/statement-dispatch";

export const runtime = "nodejs";
export const maxDuration = 120;

const callback = handleCallback<{ key: string }>(async ({ key }) => {
  if (typeof key === "string" && /^[a-f0-9-]{36}$/.test(key)) await runScheduled(key);
});

export async function POST(request: Request) {
  return callback(request);
}

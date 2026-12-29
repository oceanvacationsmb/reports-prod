import { z } from "zod";

// Keep the existing calendar API as the only task store until migration is approved.
const origin = "https://shared-calendar-api.onrender.com";
const text = z.string().trim().min(1).max(4000);
const taskInput = z.object({
  listingId: z.string().trim().min(1).max(200),
  propertyName: z.string().trim().min(1).max(200),
  taskText: text,
  assigneeName: z.string().trim().max(200).default(""),
  createdByName: z.string().trim().max(200).default("")
}).strict();

export function taskMutation(value: unknown) {
  const action = z.discriminatedUnion("action", [
    z.object({ action: z.literal("create"), task: taskInput }).strict(),
    z.object({ action: z.literal("edit"), id: z.string().uuid(), task: taskInput }).strict(),
    z.object({ action: z.enum(["complete", "delete"]), id: z.string().uuid() }).strict()
  ]).parse(value);
  if (action.action === "create") return { path: "/api/calendar-tasks", method: "POST", body: action.task };
  if (action.action === "edit") return { path: `/api/calendar-tasks/${action.id}`, method: "PATCH", body: action.task };
  return { path: `/api/calendar-tasks/${action.id}${action.action === "delete" ? "?hard=true" : ""}`, method: "DELETE", body: undefined };
}

export async function calendarRequest(path: string, method = "GET", body?: unknown) {
  const response = await fetch(`${origin}${path}`, {
    method, cache: "no-store", signal: AbortSignal.timeout(60_000), redirect: "error",
    headers: { "Content-Type": "application/json" },
    ...(body ? { body: JSON.stringify(body) } : {})
  });
  const result = await response.json();
  if (!response.ok || result.ok === false) throw Object.assign(new Error(result.message || "Shared calendar is unavailable. No local copy was saved."), { status: 502 });
  return result;
}

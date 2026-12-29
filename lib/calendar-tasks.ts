import { z } from "zod";

// Keep the existing calendar API as the only task store until migration is approved.
const origin = "https://shared-calendar-api.onrender.com";
const text = z.string().trim().min(1).max(4000);
const photo = z.object({ name: z.string().trim().min(1).max(200), dataUrl: z.string().max(150000).regex(/^data:image\/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]+$/) }).strict();
const taskInput = z.object({
  listingId: z.string().trim().min(1).max(200),
  propertyName: z.string().trim().min(1).max(200),
  taskText: text,
  assigneeName: z.string().trim().max(200).default(""),
  createdByName: z.string().trim().max(200).default("")
}).strict();

export function taskMutation(value: unknown) {
  const action = z.discriminatedUnion("action", [
    z.object({ action: z.literal("create"), task: taskInput.extend({ mediaFiles: z.array(photo).max(6).optional() }) }).strict(),
    z.object({ action: z.literal("edit"), id: z.string().uuid(), task: taskInput }).strict(),
    z.object({ action: z.enum(["complete", "delete"]), id: z.string().uuid() }).strict()
  ]).parse(value);
  if (action.action === "create") return { path: "/api/calendar-tasks", method: "POST", body: action.task };
  if (action.action === "edit") return { path: `/api/calendar-tasks/${action.id}`, method: "PATCH", body: action.task };
  return { path: `/api/calendar-tasks/${action.id}${action.action === "delete" ? "?hard=true" : ""}`, method: "DELETE", body: undefined };
}

export function taskPeopleMutation(value: unknown) {
  const input = z.discriminatedUnion("action", [
    z.object({ action: z.literal("addPerson"), kind: z.enum(["vendors", "creators"]), name: z.string().trim().min(1).max(200) }).strict(),
    z.object({ action: z.literal("renameCreator"), id: z.string().uuid(), name: z.string().trim().min(1).max(200) }).strict(),
    z.object({ action: z.literal("deleteCreator"), id: z.string().uuid() }).strict()
  ]).parse(value);
  if (input.action === "addPerson") return { path: `/api/calendar-task-${input.kind}`, method: "POST", body: { name: input.name } };
  return { path: `/api/calendar-task-creators/${input.id}`, method: input.action === "renameCreator" ? "PATCH" : "DELETE", body: input.action === "renameCreator" ? { name: input.name } : undefined };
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

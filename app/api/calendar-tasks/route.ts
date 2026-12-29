import { NextRequest } from "next/server";
import { z } from "zod";
import { assertAdmin } from "@/lib/auth";
import { calendarRequest, taskMutation, taskPeopleMutation } from "@/lib/calendar-tasks";
import { fail, ok } from "@/lib/http";

export const runtime = "nodejs";
export async function GET(req: NextRequest) {
  try {
    assertAdmin(req);
    const status = req.nextUrl.searchParams.get("status") === "completed" ? "completed" : "open";
    if (req.nextUrl.searchParams.get("people") === "1") {
      const [vendors, creators] = await Promise.all([calendarRequest("/api/calendar-task-vendors"), calendarRequest("/api/calendar-task-creators")]);
      return ok({ vendors: vendors.vendors || [], creators: creators.creators || [] }, { headers: { "Cache-Control": "private, no-store" } });
    }
    if (req.nextUrl.searchParams.get("catalog") === "1") {
      const calendar = await calendarRequest("/api/calendar-all");
      return ok({ properties: (calendar.properties || []).map((p: { listingId: string; nickname?: string; name?: string }) => ({
        listingId: p.listingId, name: p.nickname || p.name || p.listingId
      })) }, { headers: { "Cache-Control": "private, no-store" } });
    }
    return ok(await calendarRequest(`/api/calendar-tasks?status=${status}`), { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) { return error instanceof z.ZodError ? ok({ error: "Invalid task request." }, { status: 400 }) : fail(error); }
}

export async function POST(req: NextRequest) {
  try {
    const admin = assertAdmin(req);
    const input = await req.json();
    if (input.action === "create" && !input.task?.createdByName?.trim()) input.task = { ...input.task, createdByName: admin.displayName || admin.email };
    const mutation = ["addPerson", "renameCreator", "deleteCreator"].includes(input.action) ? taskPeopleMutation(input) : taskMutation(input);
    return ok(await calendarRequest(mutation.path, mutation.method, mutation.body));
  } catch (error) { return error instanceof z.ZodError ? ok({ error: "Invalid task request." }, { status: 400 }) : fail(error); }
}

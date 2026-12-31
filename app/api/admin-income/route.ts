import { NextRequest } from "next/server";
import { z } from "zod";
import { assertAdmin } from "@/lib/auth";
import { connectDb } from "@/lib/db";
import { getGuestyReservations } from "@/lib/guesty";
import { asPlain, fail, ok } from "@/lib/http";
import { Expense, Owner, Property } from "@/lib/models";
import { annualOwnerPickerLabel, isFormer11315Owner } from "@/lib/reporting/annual-source-import";
import { griAssignedProperties, sameProperty } from "@/lib/reporting/report-options";
import { ownerReportReservationQuery } from "@/lib/reporting/reservation-query";
import { listFinalMonths } from "@/lib/locked-statement-store";
import { buildAdminIncomeData, buildOwnerReport } from "@/lib/reporting/reports";
import { getSettings } from "@/lib/settings";
import { cleaningCostUpdate } from "@/lib/reporting/cleaning-costs";
import type { ExpenseLike, NormalizedReservation, OwnerLike, PropertyLike } from "@/lib/types";

export const runtime = "nodejs";

const querySchema = z.object({
  ownerId: z.string().optional(),
  includeArchived: z.boolean(),
  month: z.coerce.number().min(1).max(12).optional(),
  year: z.coerce.number().min(2000).max(2100)
});

function isAggregateOwner(owner: OwnerLike) {
  return owner.name.trim().toLowerCase() === "all properties";
}

async function mapWithConcurrency<T, R>(items: T[], concurrency: number, mapper: (item: T) => Promise<R>) {
  const results = new Array<R>(items.length);
  let nextIndex = 0;
  async function worker() {
    while (nextIndex < items.length) {
      const current = nextIndex;
      nextIndex += 1;
      results[current] = await mapper(items[current]);
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, () => worker()));
  return results;
}

async function loadIncomeReservations(owner: OwnerLike, year: number) {
  const query = ownerReportReservationQuery(year);
  let lastError: unknown;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      return await getGuestyReservations(owner, query);
    } catch (error) {
      lastError = error;
      if (attempt === 0) await new Promise((resolve) => setTimeout(resolve, 500));
    }
  }
  throw lastError;
}

export async function GET(req: NextRequest) {
  try {
    assertAdmin(req);
    await connectDb();
    const query = querySchema.parse({
      ownerId: req.nextUrl.searchParams.get("ownerId") || undefined,
      includeArchived: req.nextUrl.searchParams.get("includeArchived") === "true",
      month: req.nextUrl.searchParams.get("month") || undefined,
      year: req.nextUrl.searchParams.get("year")
    });
    const [ownerDocuments, expenseDocuments, propertyDocuments, settings] = await Promise.all([
      Owner.find(query.includeArchived ? {} : { archived: { $ne: true } }).sort({ name: 1 }).lean(),
      Expense.find({ year: query.year, ...(query.month ? { month: query.month } : {}), ...(query.ownerId ? { ownerId: query.ownerId } : {}) }).lean(),
      Property.find().sort({ name: 1 }).lean(),
      getSettings()
    ]);
    const allOwners = (asPlain(ownerDocuments) as OwnerLike[]).filter((owner) => !isAggregateOwner(owner));
    const ownerOptions = allOwners.map((owner) => ({ id: String(owner._id || owner.id), name: annualOwnerPickerLabel(owner), formerOwner: isFormer11315Owner(owner.name), archived: Boolean(owner.archived) }));
    const expenses = asPlain(expenseDocuments) as ExpenseLike[];
    const pafByOwner: { owner: string; amount: number }[] = [];
    const inactiveNames = ["MB - Tuscan C", ...(process.env.INCOME_INACTIVE_PROPERTIES || "").split("|").map((name) => name.trim()).filter(Boolean)];
    const isActive = (property: string) => !inactiveNames.some((name) => sameProperty(name, property));
    const owners = allOwners
      .filter((owner) => !query.ownerId || String(owner._id || owner.id) === query.ownerId)
      .map((owner) => {
        const properties = griAssignedProperties(owner).map((name) => sameProperty(name, "MB - Tuscan C") ? "MB-TUS-CR" : name);
        if (owner.name.trim().toUpperCase() === "BREAKERS 1670 LLC" && !properties.some((name) => sameProperty(name, "MB - BRK-1670"))) {
          properties.push("MB - BRK-1670");
        }
        return { ...owner, properties: [...new Set(properties.filter(isActive))] };
      });
    const assignedNames = owners.flatMap((owner) => owner.properties);
    const properties = (asPlain(propertyDocuments) as PropertyLike[]).filter((property) =>
      assignedNames.some((name) => sameProperty(name, property.name))
    );
    const reservationsByOwner = new Map<string, NormalizedReservation[]>();
    const expensesByOwner = new Map<string, ExpenseLike[]>();
    const warnings: string[] = [];

    await mapWithConcurrency(owners, 4, async (owner) => {
      const ownerId = String(owner._id || owner.id || "");
      const assigned = owner.properties || [];
      const isAssigned = (property: string) => isActive(property) && assigned.some((name) => sameProperty(name, property));
      expensesByOwner.set(ownerId, expenses.filter((expense) => String(expense.ownerId) === ownerId &&
        (isAssigned(expense.property) || /^(?:owner|recurring)$/i.test(expense.property))));
      if (!owner.guestyReportUrl && !owner.guestyAllPropertiesUrl) {
        reservationsByOwner.set(ownerId, []);
        warnings.push(`${owner.name}: Guesty report URL is not configured.`);
        return;
      }

      try {
        const rows = await loadIncomeReservations(owner, query.year);
        reservationsByOwner.set(ownerId, rows.filter((row) => isAssigned(row.property)));
        if (!query.month) {
          const lockedMonths = await listFinalMonths(ownerId, query.year);
          const report = buildOwnerReport(owner, rows, expenses.filter((expense) => String(expense.ownerId) === ownerId),
            settings, { reportKey: "1099", current1099: true, year: query.year, lockedMonths }, properties);
          if (typeof report.internalPaf === "number") pafByOwner.push({ owner: annualOwnerPickerLabel(owner), amount: report.internalPaf });
        }
      } catch (error) {
        reservationsByOwner.set(ownerId, []);
        warnings.push(`${owner.name}: ${error instanceof Error ? error.message : "Reservation data could not be loaded."}`);
      }
    });

    const income = buildAdminIncomeData(owners, reservationsByOwner, expensesByOwner, settings, query, properties);
    return ok({ income, warnings, ownerOptions, pafByOwner: pafByOwner.sort((a, b) => a.owner.localeCompare(b.owner)) });
  } catch (error) {
    return fail(error);
  }
}

export async function PATCH(req: NextRequest) {
  try {
    assertAdmin(req);
    await connectDb();
    const { changes } = z.object({
      changes: z.array(z.object({
        property: z.string().trim().min(1).max(200),
        year: z.number().int().min(2000).max(2100),
        cleaningCost: z.number().finite().min(0).max(100000)
      })).min(1).max(500)
    }).parse(await req.json());
    await Property.bulkWrite(changes.map(({ property, year, cleaningCost }) => cleaningCostUpdate(property, year, cleaningCost)));
    return ok({ saved: true });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return ok({ error: "Provide a property, a valid year, and a nonnegative cleaning cost for each change." }, { status: 400 });
    }
    return fail(error);
  }
}

import type { OwnerLike, PropertyLike } from "@/lib/types";

export function datedCleaningCost(owner: Pick<OwnerLike, "name">, property: PropertyLike | undefined, date: string) {
  const dated = (property?.cleaningCostHistory || []).filter(rate =>
    /^\d{4}-\d{2}-\d{2}$/.test(rate.effectiveFrom) && rate.effectiveFrom <= date &&
    Number.isFinite(rate.amount) && rate.amount >= 0)
    .sort((a, b) => b.effectiveFrom.localeCompare(a.effectiveFrom))[0];
  if (dated) return dated.amount;
  if (/^eran maron$/i.test(owner.name.trim())) return date < "2027-01-01" ? 325 : 400;
  if (typeof property?.cleaningCost === "number") return property.cleaningCost;
  const code = owner.name.match(/^(115c|827b|[\d]+(?:-\d+)?)(?=\s|-|$)/i)?.[1]?.replaceAll("-", "").toLowerCase();
  const costs: Record<string, number> = {
    "3104": 325, "1463": 400, "827": 400, "827b": 400, "11313": 400,
    "115c": 400, "20427": 400, "1552": 200, "2131": 250
  };
  return code ? costs[code] : undefined;
}

export function cleaningCostUpdate(property: string, year: number, amount: number) {
  const effectiveFrom = `${year}-01-01`;
  return { updateOne: { filter: { name: property }, upsert: true, update: [{ $set: {
    name: { $literal: property },
    cleaningCostHistory: { $concatArrays: [
      { $filter: { input: { $ifNull: ["$cleaningCostHistory", []] }, as: "rate", cond: { $ne: ["$$rate.effectiveFrom", effectiveFrom] } } },
      { $literal: [{ effectiveFrom, amount }] }
    ] }
  } }] } };
}

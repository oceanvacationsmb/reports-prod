import { Owner, Property } from "@/lib/models";
import type { PropertyLike } from "@/lib/types";
import { missingPropertyNames, propertyTaxLocation } from "@/lib/property-tax-settings";
import { propertyAddressBackfills } from "@/lib/property-address-backfill";

// Only missing records/fields are created. Existing saved tax choices are never replaced.
export async function ensurePropertyTaxSettings(names?: string[]) {
  const assigned = names ?? (await Owner.find({ archived: { $ne: true } }).select("properties").lean()).flatMap((owner: { properties?: string[] }) => owner.properties || []);
  const existing = await Property.find().lean() as PropertyLike[];
  const operations: Array<{ updateOne: { filter: Record<string, unknown>; update: Record<string, unknown>; upsert?: boolean } }> = missingPropertyNames(assigned, existing).map(name => ({
    updateOne: { filter: { name }, update: { $setOnInsert: { name, taxFlags: {} } }, upsert: true }
  }));
  for (const property of existing) {
    const location = propertyTaxLocation(property);
    for (const key of ["street2", "unitType", "unit", "municipalityCode"] as const) {
      if (property[key] === undefined) {
        operations.push({ updateOne: { filter: { _id: property._id, [key]: { $exists: false } }, update: { $set: { [key]: location[key] } } } });
      }
    }
  }
  if (operations.length) await Property.bulkWrite(operations);
  const addressUpdates = propertyAddressBackfills(assigned, await Property.find().lean() as PropertyLike[]);
  if (addressUpdates.length) await Property.bulkWrite(addressUpdates);
}

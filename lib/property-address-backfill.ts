import type { PropertyLike } from "@/lib/types";
import { sameProperty } from "@/lib/reporting/report-options";
import { addressIsComplete, parseSingleLineAddress, postalAddressFromProperty } from "@/lib/reporting/property-address";
import { propertyLocationUpdate, propertyTaxLocation } from "@/lib/property-tax-settings";

const fields = ["street", "street2", "unitType", "unit", "city", "state", "postalCode", "reportAddress"] as const;

export function propertyAddressBackfills(names: string[], existing: PropertyLike[], rows: Array<{ property?: string; listingAddress?: string }> = []) {
  return names.flatMap(name => {
    const matches = existing.filter(property => sameProperty(property.name, name));
    if (matches.length > 1) return [];
    const target = matches[0];
    if (target && addressIsComplete(postalAddressFromProperty(target)) && target.street && target.city && target.state && target.postalCode) return [];
    const candidates: Partial<PropertyLike>[] = [];
    if (target && addressIsComplete(postalAddressFromProperty(target))) candidates.push(target);
    for (const row of rows.filter(row => sameProperty(row.property, name))) {
      const address = parseSingleLineAddress((row.listingAddress || "").replace(/,?\s*United States(?: of America)?\.?$/i, ""));
      if (addressIsComplete(address)) candidates.push({ reportAddress: row.listingAddress });
    }
    // Only this user-confirmed replacement shares a physical address, not bookings.
    if (!candidates.length && sameProperty(name, "NMB - 400ANEW")) {
      const sources = existing.filter(property => sameProperty(property.name, "NMB - 400A") && addressIsComplete(postalAddressFromProperty(property)));
      if (sources.length === 1) candidates.push(sources[0]);
    }
    const addresses = candidates.map(candidate => propertyLocationUpdate(propertyTaxLocation(candidate as PropertyLike)));
    if (!addresses.length || new Set(addresses.map(address => JSON.stringify(fields.map(field => address[field] || "")))).size !== 1) return [];
    const source = addresses[0];
    const targetAddress = target ? propertyTaxLocation(target) : undefined;
    if (targetAddress && fields.filter(field => field !== "reportAddress").some(field => targetAddress[field] && source[field] && targetAddress[field]!.trim().toLowerCase() !== source[field]!.trim().toLowerCase())) return [];
    const update = Object.fromEntries(fields.filter(field => !target?.[field] && source[field]).map(field => [field, source[field]]));
    if (!Object.keys(update).length) return [];
    const filter: Record<string, unknown> = target ? { _id: target._id, ...Object.fromEntries(Object.keys(update).map(field => [field, { $in: [null, ""] }])) } : { name };
    return [{ updateOne: { filter, update: { $set: update, ...(!target ? { $setOnInsert: { name, taxFlags: {} } } : {}) }, upsert: !target } }];
  });
}

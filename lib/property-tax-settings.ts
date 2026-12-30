import { z } from "zod";
import type { PropertyLike } from "@/lib/types";
import { parseSingleLineAddress, postalAddressFromProperty, singleLineAddress, streetAndUnit } from "@/lib/reporting/property-address";
import { sameProperty, reportPropertyChoices } from "@/lib/reporting/report-options";
import { scLocationCodes } from "@/lib/tax-forms/sc-location-codes";

export const propertyLocationFields = {
  street2: z.string().trim().max(200).optional(),
  unitType: z.enum(["", "UNIT", "APT", "STE"]).optional(),
  unit: z.string().trim().max(40).optional(),
  municipalityCode: z.string().trim().refine(value => !value || scLocationCodes.some(([code]) => code === value), "Choose a supported ST-604 code.").optional()
};

export function codeFromTaxFlags(flags: Record<string, boolean> = {}) {
  if (!flags.SC) return "";
  const cities = ["MB", "NMB", "SSB"].filter(key => flags[key]);
  if (cities.length > 1 || (flags.GTC && (cities.length || flags.HC))) return "";
  if (cities.length === 1 && flags.HC) return ({ MB: "2615", NMB: "2620", SSB: "2883" } as Record<string, string>)[cities[0]];
  if (!cities.length && flags.HC) return "1026";
  return "";
}

export function propertyTaxLocation(property: PropertyLike) {
  const address = postalAddressFromProperty({ reportAddress: property.reportAddress, street: property.street, city: property.city, state: property.state, postalCode: property.postalCode });
  const parts = streetAndUnit(address.street);
  const unit = property.unit ?? parts.unit;
  return { ...address, street: parts.street, street2: property.street2 || "",
    unitType: unit ? property.unitType || parts.unitType || "UNIT" : "", unit,
    municipalityCode: property.municipalityCode ?? codeFromTaxFlags(property.taxFlags) };
}

// New structured saves own the formatted address; legacy full-address requests remain supported.
export function propertyLocationUpdate(value: Partial<PropertyLike>, existing?: PropertyLike) {
  if (value.street2 === undefined && value.unit === undefined && value.unitType === undefined) {
    if (value.reportAddress?.trim()) {
      const parsed = parseSingleLineAddress(value.reportAddress);
      if (!parsed.city || !parsed.state || !parsed.postalCode) return value;
      const parts = streetAndUnit(parsed.street);
      return { ...value, ...parsed, street: parts.street, unit: parts.unit, unitType: parts.unitType };
    }
    if (![value.street, value.city, value.state, value.postalCode].some(field => field !== undefined)) return value;
  }
  const location = { ...(existing ? propertyTaxLocation(existing) : {}), ...value };
  const street = location.street || "";
  const unitType = location.unit ? location.unitType || "UNIT" : "";
  const physicalStreet = [street, location.street2, location.unit ? `${unitType} ${location.unit}` : ""].filter(Boolean).join(", ");
  return { ...value, street, street2: location.street2 || "", unit: location.unit || "", unitType,
    reportAddress: singleLineAddress({ street: physicalStreet, city: location.city || "", state: location.state || "", postalCode: location.postalCode || "" }) };
}

export function missingPropertyNames(names: string[], existing: PropertyLike[]) {
  const missing: string[] = [];
  for (const name of reportPropertyChoices(names)) {
    if (![...existing, ...missing.map(name => ({ name }))].some(property => sameProperty(property.name, name))) missing.push(name);
  }
  return missing;
}

export function assertSavedTaxLocation(update: Partial<PropertyLike>, saved: PropertyLike) {
  for (const key of ["street", "street2", "unitType", "unit", "city", "state", "postalCode", "municipalityCode"] as const) {
    if (update[key] !== undefined && (saved[key] || "").trim() !== update[key]!.trim()) {
      throw Object.assign(new Error(`Tax settings did not save (${key}). Reload the page and try again.`), { status: 500 });
    }
  }
}

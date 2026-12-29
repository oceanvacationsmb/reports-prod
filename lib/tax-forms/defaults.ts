import { sameProperty } from "@/lib/reporting/report-options";
import type { PropertyLike } from "@/lib/types";
import type { JurisdictionSettings } from "@/lib/tax-forms/prepare";
import type { TaxFormKind } from "@/lib/tax-forms/calculate";

const routes = {
  georgetown: { name: "Georgetown County", properties: ["GC - 1463"], accommodationRate: 0.03, hospitalityRate: 0.02 },
  surfside: { name: "Surfside Beach", properties: ["GCSSB - 113B-13N", "GCSSB - 115C 15N", "GCSSB - 120B-14"], accommodationRate: 0.005, hospitalityRate: 0.01 }
};

export function defaultTaxJurisdiction(kind: TaxFormKind): JurisdictionSettings {
  const { name, accommodationRate, hospitalityRate } = routes[kind];
  return {
    id: `uploaded-${kind}`, name, formKind: kind, accommodationRate, hospitalityRate,
    discountRate: kind === "surfside" ? 0.02 : 0,
    penaltyRatePerMonth: 0.05, hasTemplate: true,
    accountNumber: "", federalId: "", businessName: "", ownerName: "", street: "",
    city: "", state: "", postalCode: "", email: "", signatureName: "", position: "", phone: ""
  };
}

export function defaultsForFiling(properties: PropertyLike[], saved: JurisdictionSettings[]) {
  const jurisdictions = [...saved];
  const routedProperties = properties.map((property) => {
    if (property.jurisdictionId || property.excludeFromTaxReport) return property;
    const kind = property.taxFlags?.SSB ? "surfside" : (Object.keys(routes) as TaxFormKind[]).find((key) =>
      routes[key].properties.some((name) => sameProperty(name, property.name))
    );
    if (!kind) return property;
    const candidates = jurisdictions.filter((item) => item.formKind === kind);
    if (candidates.length > 1) return property;
    const jurisdiction = candidates[0] || defaultTaxJurisdiction(kind);
    if (!candidates.length) jurisdictions.push(jurisdiction);
    return { ...property, jurisdictionId: jurisdiction.id };
  });
  return { jurisdictions, routedProperties };
}

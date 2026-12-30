import { createHash } from "node:crypto";
import { read, write, utils } from "xlsx";
import { z } from "zod";
import { PDFDocument, StandardFonts } from "pdf-lib";
import type { PropertyTaxReport } from "@/lib/reporting/report-taxes";
import { parseSingleLineAddress, streetAndUnit } from "@/lib/reporting/property-address";
import { scLocationCodes } from "@/lib/tax-forms/sc-location-codes";
import { propertyTaxLocation } from "@/lib/property-tax-settings";
import { sameProperty } from "@/lib/reporting/report-options";
import type { PropertyLike } from "@/lib/types";

export const SC_TEMPLATE_URL = "https://dor.sc.gov/sites/dor/files/Documents/MyDORWAY-templates/LocationsTemplate.xls";
export const SC_CODES_URL = "https://dor.sc.gov/sites/dor/files/forms/ST-604.pdf";
export const SC_PORTAL_URL = "https://mydorway.dor.sc.gov/";
export const SC_HEADERS = ["Street 1", "Street 2", "Unit Type", "Unit", "City", "Zip Code", "Municipality Code", "Net Taxable Sales for This Location"];
// ST-604, rev. 4/9/25. County codes are for locations outside municipalities.
const codeByGroup: Record<string, string> = {
  "SC, MB, HORRY": "2615", "SC, NMB, HORRY": "2620", "SC, SSB, HORRY": "2883", "SC, HORRY": "1026"
};
export const locationSchema = z.object({
  property: z.string().trim().min(1).max(200), street1: z.string().trim().max(200),
  street2: z.string().trim().max(200), unitType: z.string().trim().max(30), unit: z.string().trim().max(40),
  city: z.string().trim().max(100), zip: z.string().trim().max(10), municipalityCode: z.string().trim().max(4),
  amount: z.number().finite().nonnegative()
}).strict();
export type ScLocation = z.infer<typeof locationSchema>;
export type ScPlan = { year: number; month: number; periodLabel: string; reportAmount: number; locations: ScLocation[]; blockers: string[] };

export function normalizedScLocation(row: ScLocation): ScLocation {
  const parts = streetAndUnit(row.street1);
  if (!parts.unit || (row.unit && row.unit.toUpperCase() !== parts.unit.toUpperCase())) return row;
  return { ...row, street1: parts.street, unitType: row.unitType || parts.unitType, unit: row.unit || parts.unit };
}

export function validateLocations(locations: ScLocation[], expected: number) {
  const errors: string[] = [];
  const seen = new Set<string>();
  for (const row of locations) {
    const key = row.property.toLowerCase();
    if (seen.has(key)) errors.push(`${row.property}: duplicate location.`);
    seen.add(key);
    if (!row.street1 || !row.city || !/^\d{5}(-\d{4})?$/.test(row.zip)) errors.push(`${row.property}: complete the SC street, city and ZIP.`);
    if (!scLocationCodes.some(([code]) => code === row.municipalityCode)) errors.push(`${row.property}: confirm a supported ST-604 municipality/county code.`);
    if (!Number.isFinite(row.amount) || row.amount < 0) errors.push(`${row.property}: invalid sales amount.`);
  }
  if (!locations.length) errors.push("No reportable locations were found.");
  const cents = (n: number) => Math.round(n * 100);
  if (!Number.isFinite(expected) || cents(locations.reduce((sum, r) => sum + r.amount, 0)) !== cents(expected)) errors.push("Location sales do not reconcile to the monthly report.");
  return errors;
}

export function buildScPlan(report: PropertyTaxReport, month: number, year: number, properties?: PropertyLike[]): ScPlan {
  const locations = report.groups.flatMap(group => group.rows.map(row => {
    const property = properties?.find(property => sameProperty(property.name, row.property));
    if (property) {
      const location = propertyTaxLocation(property);
      return normalizedScLocation({ property: row.property, street1: location.street, street2: location.street2,
        unitType: location.unitType, unit: location.unit, city: location.city, zip: location.postalCode,
        municipalityCode: location.state === "SC" ? location.municipalityCode : "", amount: row.amountToReport });
    }
    const address = parseSingleLineAddress(row.address || "");
    return normalizedScLocation({ property: row.property, street1: address.street, street2: "", unitType: "", unit: "", city: address.city,
      zip: address.postalCode, municipalityCode: !properties && address.state === "SC" ? codeByGroup[group.destination] || "" : "", amount: row.amountToReport });
  }));
  return { year, month, periodLabel: report.periodLabel, reportAmount: report.amountToReport, locations,
    blockers: validateLocations(locations, report.amountToReport) };
}

export function refreshScPlanLocations(plan: ScPlan, properties: PropertyLike[]) {
  const missing: string[] = [];
  const locations = plan.locations.map(row => {
    const property = properties.find(property => sameProperty(property.name, row.property));
    if (!property) {
      missing.push(`${row.property}: property missing from Tax Settings.`);
      return { ...row, municipalityCode: "" };
    }
    const location = propertyTaxLocation(property);
    return normalizedScLocation({ ...row, street1: location.street, street2: location.street2,
      unitType: location.unitType, unit: location.unit, city: location.city, zip: location.postalCode,
      municipalityCode: location.state === "SC" ? location.municipalityCode : "" });
  });
  const blockers = [...validateLocations(locations, plan.reportAmount), ...missing];
  const changed = locations.some((row, index) => (Object.keys(row) as Array<keyof ScLocation>).some(key => row[key] !== plan.locations[index][key]))
    || JSON.stringify(blockers) !== JSON.stringify(plan.blockers);
  return { plan: { ...plan, locations, blockers }, changed };
}

export function scWorkbook(template: Buffer, locations: ScLocation[]) {
  const book = read(template, { type: "buffer", cellStyles: true });
  const sheet = book.Sheets.Sheet1;
  if (book.SheetNames.length !== 1 || !sheet) throw new Error("SC template changed. Review its layout before preparing an upload.");
  const header = utils.sheet_to_json<unknown[]>(sheet, { header: 1, defval: "" })[0];
  if (JSON.stringify(header) !== JSON.stringify(SC_HEADERS)) throw new Error("SC template columns changed. Upload preparation was stopped.");
  if (utils.decode_range(sheet["!ref"] || "A1").e.r > 0) throw new Error("Use the blank official SC template, not a previous filing.");
  // SheetJS exposes an unsupported language metadata property as "undefined".
  // Remove that metadata key only; retain the original template as a separate artifact.
  if (book.Custprops) delete (book.Custprops as Record<string, unknown>).undefined;
  if (book.Props) delete (book.Props as Record<string, unknown>).undefined;
  utils.sheet_add_aoa(sheet, locations.map(normalizedScLocation).map(r => [r.street1, r.street2, r.unitType, r.unit, r.city, r.zip, r.municipalityCode, r.amount]), { origin: "A2" });
  for (let row = 2; row <= locations.length + 1; row++) sheet[`H${row}`].z = "0.00";
  const bytes = Buffer.from(write(book, { type: "buffer", bookType: "biff8", cellStyles: true }));
  const saved = utils.sheet_to_json<unknown[]>(read(bytes, { type: "buffer" }).Sheets.Sheet1, { header: 1, defval: "" });
  if (saved.length !== locations.length + 1 || JSON.stringify(saved[0]) !== JSON.stringify(SC_HEADERS)) throw new Error("SC workbook verification failed.");
  return bytes;
}

export const checksum = (bytes: Buffer | string) => createHash("sha256").update(bytes).digest("hex");

export async function scReviewPdf(plan: ScPlan) {
  const pdf = await PDFDocument.create(), font = await pdf.embedFont(StandardFonts.Helvetica);
  let page = pdf.addPage([612, 792]), y = 750;
  function line(value: string, size = 10) {
    const clean = value.replace(/[^\x20-\x7e]/g, " ");
    const words = clean.split(/\s+/); let current = "";
    for (const word of words) {
      if (current && font.widthOfTextAtSize(`${current} ${word}`, size) > 520) { draw(current, size); current = word; }
      else current = current ? `${current} ${word}` : word;
    }
    draw(current, size);
  }
  function draw(text: string, size: number) {
    if (y < 48) { page = pdf.addPage([612, 792]); y = 750; }
    page.drawText(text, { x: 46, y, size, font }); y -= size + 8;
  }
  line("Ocean Vacations | SC Filing Review", 17);
  line(`${plan.periodLabel} | DRAFT - NOT FILED`, 13);
  line(`Monthly report amount: $${plan.reportAmount.toFixed(2)}`);
  line("Candidate sales from the monthly tax report. Confirm exemptions and portal entries before filing.");
  for (const item of plan.locations) {
    const row = normalizedScLocation(item);
    line(`${[row.street1, row.street2, [row.unitType, row.unit].filter(Boolean).join(" ")].filter(Boolean).join(", ")} | $${row.amount.toFixed(2)}`, 11);
    line([row.city, "SC", row.zip].filter(Boolean).join(", "));
    line(`ST-604 code: ${row.municipalityCode || "MISSING"}`);
  }
  if (plan.blockers.length) { line("Checks requiring attention", 12); for (const error of plan.blockers) line(error); }
  line("No upload, return submission, or payment has been made.");
  return Buffer.from(await pdf.save());
}

export function scReadiness(plan: ScPlan, reviewed: boolean) {
  const blockers = validateLocations(plan.locations, plan.reportAmount);
  return { blockers, status: reviewed && !blockers.length ? "ready_for_supervised_test" as const : "draft" as const };
}

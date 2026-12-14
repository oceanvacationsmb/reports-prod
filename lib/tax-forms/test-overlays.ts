import { PDFDocument, StandardFonts, rgb, type PDFPage } from "pdf-lib";
import type { PropertyTaxReport, TaxPropertyRow } from "@/lib/reporting/report-taxes";

import { sameProperty } from "@/lib/reporting/report-options";

const forms = [
  { id: "horry", name: "Horry County", flag: "HORRY" },
  { id: "myrtle", name: "Myrtle Beach", flag: "MB" },
  { id: "north-myrtle", name: "North Myrtle Beach", flag: "NMB" }
] as const;

// The standard filing API only knows Georgetown and Surfside. Verify the
// other jurisdictions against the schedules actually embedded in this packet.
export function uncoveredActivity<T extends Pick<TaxPropertyRow, "property" | "amountToReport">>(
  unassigned: T[], report: PropertyTaxReport,
  files: { id: string; pdf?: string; schedule?: Pick<TaxPropertyRow, "property" | "amountToReport">[] }[]
) {
  return unassigned.filter(row => {
    const groups = report.groups.filter(group => group.rows.some(item => sameProperty(item.property, row.property)));
    if (groups.length !== 1) return true;
    const flags = groups[0].destination.split(",").map(part => part.trim()).filter(flag => flag !== "SC");
    if (!flags.length) return true;
    return flags.some(flag => {
      const form = forms.find(item => item.flag === flag);
      const file = form && files.find(item => item.id === form.id && item.pdf);
      const entries = file?.schedule?.filter(item => sameProperty(item.property, row.property)) || [];
      return entries.length !== 1 || entries[0].amountToReport !== row.amountToReport;
    });
  });
}

type FormId = typeof forms[number]["id"];
type Profile = {
  account?: string;
  federalId?: string;
  business?: string;
  address?: string;
  phone?: string;
  onlineCode?: string;
  businessLicense?: string;
  retailLicense?: string;
  customerId?: string;
};

const cents = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100;
const amount = (value: number) => value.toFixed(2);
const safe = (value: string) => value.replace(/[^\x20-\x7e]/g, " ");
const dateText = (date: Date) => new Intl.DateTimeFormat("en-US", {
  timeZone: "UTC", month: "2-digit", day: "2-digit", year: "numeric"
}).format(date);

type Entry = TaxPropertyRow & { countyLine: number };

const countyLines = new Map([
  ["SC, HORRY", 1], ["SC, MB, HORRY", 6], ["SC, NMB, HORRY", 7], ["SC, SSB, HORRY", 8]
]);

export async function overlayTaxForm(
  id: FormId, source: Uint8Array, rows: Entry[], profile: Profile,
  year: number, month: number, monthsLate: number, filedOn = new Date()
) {
  const original = await PDFDocument.load(source);
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const page = id === "north-myrtle"
    ? pdf.addPage([original.getPage(0).getWidth(), 274])
    : pdf.addPage((await pdf.copyPages(original, [0]))[0]);
  if (id === "north-myrtle") {
    const first = original.getPage(0);
    const slip = await pdf.embedPage(first, {
      left: 0, right: first.getWidth(), bottom: first.getHeight() - 274, top: first.getHeight()
    });
    page.drawPage(slip);
  }

  const ink = rgb(0.1, 0.22, 0.3);
  const draw = (target: PDFPage, value: string, x: number, baseline: number, size = 9, width?: number) => {
    const label = safe(value);
    const fitted = width && label ? Math.min(size, size * width / font.widthOfTextAtSize(label, size)) : size;
    target.drawText(label, { x, y: target.getHeight() - baseline, font, size: fitted, color: ink });
  };
  const place = (value: string | undefined, x: number, y: number, width?: number) => {
    if (value) draw(page, value, x, y, 9, width);
  };
  const cover = (x: number, top: number, width: number, height: number) => {
    page.drawRectangle({ x, y: page.getHeight() - top - height, width, height, color: rgb(1, 1, 1) });
  };
  const right = (value: number, x: number, y: number) => place(amount(value), x - font.widthOfTextAtSize(amount(value), 9), y);
  const due = new Date(Date.UTC(year, month, 20));
  const monthName = new Date(Date.UTC(year, month - 1, 1)).toLocaleString("en-US", { month: "long", timeZone: "UTC" });
  const gross = cents(rows.reduce((sum, row) => sum + row.amountToReport, 0));
  const signature = "TZAHI ISRAEL";
  let draftReason = profile.account ? "" : "Account number is missing.";

  if (id === "horry") {
    const lines = [
      { baseline: 259, line: 1, rate: 0.03 },
      { baseline: 276, line: 2, rate: 0.015 },
      { baseline: 293, line: 3, rate: 0.015 },
      { baseline: 310, line: 4, rate: 0.015 },
      { baseline: 328, line: 5, rate: 0.015 },
      { baseline: 348, line: 6, rate: 0.015 },
      { baseline: 366, line: 7, rate: 0.015 },
      { baseline: 383, line: 8, rate: 0.015 }
    ];
    let total = 0;
    for (const { baseline, line, rate } of lines) {
      const revenue = cents(rows.filter((row) => row.countyLine === line).reduce((sum, row) => sum + row.amountToReport, 0));
      const tax = cents(revenue * rate);
      cover(488, baseline - 8, 30, 9);
      cover(723, baseline - 8, 30, 9);
      right(revenue, 525, baseline);
      right(tax, 759, baseline);
      total += tax;
    }
    for (const baseline of [405, 427, 443]) cover(724, baseline - 8, 30, 9);
    if (monthsLate > 0) draftReason = "Confirm the county penalty before filing.";
    else right(0, 759, 405);
    right(0, 759, 427);
    if (monthsLate === 0) right(cents(total), 759, 443);
    place(monthName, 609, 70);
    place(String(year), 716, 70);
    place(profile.account, 123, 164);
    place(profile.customerId, 123, 178);
    place(profile.business, 118, 192);
    place(profile.federalId, 619, 159);
    place(profile.retailLicense, 627, 206);
    place(signature, 47, 563);
    place(profile.phone, 486, 563);
    place(dateText(filedOn), 650, 563);
  } else if (id === "myrtle") {
    const hospitality = cents(gross * 0.01);
    const accommodations = cents(gross * 0.005);
    const hospitalityPenalty = monthsLate > 0 ? cents(hospitality * 0.1) : 0;
    const accommodationsPenalty = cents(accommodations * monthsLate * 0.02);
    const lines = [0, gross, 0, gross, hospitality, hospitalityPenalty, hospitality + hospitalityPenalty,
      accommodations, accommodationsPenalty, accommodations + accommodationsPenalty, 0, 0,
      hospitality + hospitalityPenalty + accommodations + accommodationsPenalty];
    [308, 327, 344, 363, 383, 400, 419, 455, 470, 485, 520, 539, 637].forEach((y, index) => {
      right(lines[index], 429, y);
    });
    const [street, ...locality] = (profile.address || "").split(",").map((part) => part.trim());
    place(profile.business, 21, 132, 132);
    place(street, 21, 152, 132);
    place(locality.join(", "), 21, 173, 132);
    place(profile.account, 202, 129, 85);
    place(profile.federalId, 295, 129, 48);
    place(profile.businessLicense, 202, 169, 85);
    place(profile.retailLicense, 291, 169, 51);
    place("Monthly", 493, 155, 71);
    place(monthName + " " + year, 439, 111, 65);
    place(dateText(due), 518, 111);
    place(signature, 20, 685);
    place("Admin", 202, 685);
    place(profile.phone, 349, 685);
    place(dateText(filedOn), 460, 685);
  } else {
    const tax = cents(gross * 0.015);
    const filingDay = filedOn.toLocaleDateString("en-US", { timeZone: "America/New_York" });
    const [filedMonth, filedDay, filedYear] = filingDay.split("/").map(Number);
    const filedDate = Date.UTC(filedYear, filedMonth - 1, filedDay);
    const closed = () => {
      const day = due.getUTCDay();
      const mlkDay = due.getUTCMonth() === 0 && day === 1 && due.getUTCDate() >= 15 && due.getUTCDate() <= 21;
      return day === 0 || day === 6 || mlkDay;
    };
    while (closed()) due.setUTCDate(due.getUTCDate() + 1);
    const discount = cents(tax * 0.02);
    const timely = filedDate <= due.getTime();
    if (!timely && tax > 0) draftReason = "Verify the payment date and any penalty before filing.";
    const penalty = cents(tax * 0.05 * monthsLate);
    cover(23, 106, 85, 17);
    cover(112, 106, 93, 17);
    place(monthName + " " + year, 34, 118, 68);
    place(dateText(due), 132, 118);
    place(profile.account, 516, 46, 78);
    place(profile.onlineCode, 516, 76, 78);
    right(gross, 450, 145);
    right(tax, 568, 145);
    right(tax, 568, 172);
    if (timely) right(discount, 568, 190);
    else place("On-time discount: $" + amount(discount), 31, 222);
    right(cents(tax - (timely ? discount : 0) + penalty), 568, 234);
    const [street, ...locality] = (profile.address || "").split(",").map((part) => part.trim());
    place(profile.business, 31, 169, 260);
    place(street, 31, 183, 260);
    place(locality.join(", "), 31, 197, 260);
    place(signature, 105, 239);
  }

  if (draftReason) place("DRAFT - " + draftReason, 20, page.getHeight() - 5, page.getWidth() - 40);
  let schedule = pdf.addPage([612, 792]);
  let y = 42;
  const title = forms.find((form) => form.id === id)?.name || "";
  const heading = () => {
    draw(schedule, title + " | Property Schedule", 42, 42, 15);
    draw(schedule, monthName + " " + year, 42, 64, 11);
    y = 92;
  };
  heading();
  for (const row of rows) {
    if (y > 728) {
      schedule = pdf.addPage([612, 792]);
      heading();
    }
    draw(schedule, row.property, 42, y, 10, 390);
    draw(schedule, "$" + amount(row.amountToReport), 480, y);
    if (row.address) draw(schedule, row.address, 42, y + 15, 9, 430);
    y += 36;
  }
  draw(schedule, "Total taxable revenue", 42, y, 10);
  draw(schedule, "$" + amount(gross), 480, y, 10);

  return { pdf: await pdf.save(), draftReason };
}

export async function generateTestForm(kind: string, report: PropertyTaxReport, year: number, month: number, monthsLate: number, signal: AbortSignal) {
  const form = forms.find(({ id }) => id === kind);
  if (!form) return null;
  const { id, name, flag } = form;
    try {
      const rows = report.groups.flatMap((group) => {
        if (!group.destination.split(",").some((part) => part.trim() === flag)) return [];
        return group.rows.map((row) => ({ ...row, countyLine: countyLines.get(group.destination) || 0 }));
      });
      if (id === "horry" && rows.some((row) => !row.countyLine)) {
        throw new Error("A property has no matching Horry County form line.");
      }
      const response = await fetch("/api/tax-test/template?kind=" + id, { signal });
      if (!response.ok) throw new Error("The uploaded template could not be read.");
      const profile = JSON.parse(decodeURIComponent(response.headers.get("X-Tax-Profile") || "%7B%7D")) as Profile;
      const output = await overlayTaxForm(id, new Uint8Array(await response.arrayBuffer()), rows, profile, year, month, monthsLate);
      let binary = "";
      for (let offset = 0; offset < output.pdf.length; offset += 0x6000) {
        binary += String.fromCharCode(...output.pdf.subarray(offset, offset + 0x6000));
      }
      return { id, name, pdf: btoa(binary), draftReason: output.draftReason, schedule: rows.map(({ property, amountToReport }) => ({ property, amountToReport })) };
    } catch (error) {
      return { id, name, error: error instanceof Error ? error.message : "Unable to generate this PDF." };
    }
}

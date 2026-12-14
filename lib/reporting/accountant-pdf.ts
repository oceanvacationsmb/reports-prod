import { PDFDocument, StandardFonts, rgb } from "pdf-lib";

export type AccountantPage = {
  year: number; recipient: string; dba?: string; address?: string; ein?: string; ssnLast4?: string; ssn?: string;
  net: number; pmc: number; recurring: number; expenses: number; cleaning: number;
  adjustment: number; processedCents: number | null;
};

const currency = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const money = (cents: number) => currency.format((cents || 0) / 100);
const cents = (amount: number) => {
  if (!Number.isFinite(amount)) throw new Error("Incomplete annual statement figures.");
  return Math.round(amount * 100);
};

export function accountantRows(p: AccountantPage) {
  // Use the statement expense total, including charges against direct stays,
  // without adding any owner-direct deposits to accommodation.
  const rows: [string, number | null][] = [
    ["Net Accommodation", cents(p.net)],
    ["Property Management Commission (PMC)", -cents(p.pmc)],
    ["Recurring Charges", -cents(p.recurring)],
    ["Management Reimbursements", -cents(p.expenses)],
    ["Owner Stay Cleaning", -cents(p.cleaning)]
  ];
  if (p.adjustment) rows.push(["Agreed Payout Adjustment", cents(p.adjustment)]);
  const calculated = rows.reduce((sum, [, value]) => sum + (value ?? 0), 0);
  if (p.processedCents !== null && calculated !== p.processedCents) {
    rows.push(["Statement Net", calculated], ["Processed ACH minus Statement Net", p.processedCents - calculated]);
  }
  rows.push(["Processed ACH Total", p.processedCents]);
  return rows;
}

export function accountantIdLine(p: Pick<AccountantPage, "ein" | "ssnLast4" | "ssn">) {
  const ein = p.ein?.trim().match(/^(\d{2})-?(\d{7})$/);
  if (ein) return "EIN " + ein[1] + "-" + ein[2];
  if (p.ssn && /^\d{3}-\d{2}-\d{4}$/.test(p.ssn)) return "SSN " + p.ssn;
  if (p.ssnLast4 && /^\d{4}$/.test(p.ssnLast4)) return "SSN ***-**-" + p.ssnLast4;
  return "Tax ID unavailable";
}

export async function accountantPdf(owners: AccountantPage[]) {
  const doc = await PDFDocument.create();
  const regular = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const ink = rgb(.08, .18, .17), teal = rgb(.04, .36, .33), red = rgb(.56, .17, .14);
  const tint = rgb(.89, .95, .93), gray = rgb(.96, .97, .97);
  for (const p of owners) {
    const page = doc.addPage([612, 792]);
    function text(value: string, x: number, y: number, size: number, width: number,
      font = regular, color = ink, align: "left" | "right" | "center" = "left") {
      const clean = value.replace(/\s+/g, " ").trim();
      if (!clean) return;
      const scale = font.widthOfTextAtSize(clean, 1);
      const fit = Math.min(size, width / scale);
      if (fit < 8) throw new Error("Annual owner information is too long for the accountant PDF.");
      const offset = (width - scale * fit) * (align === "center" ? .5 : align === "right" ? 1 : 0);
      page.drawText(clean, { x: x + offset, y, size: fit, font, color });
    }
    text("OCEAN VACATIONS INC", 46, 736, 12, 300, bold, teal);
    text("01/01/" + p.year + " - 12/31/" + p.year, 347, 736, 11, 219, bold, ink, "right");
    text("Annual Owner Summary", 46, 696, 26, 520, bold);
    text(p.recipient, 46, 651, 16, 520, bold);
    let y = 631;
    const details = [p.dba && p.dba !== p.recipient ? "DBA " + p.dba : "",
      ...(p.address || "").split(/\r?\n/), accountantIdLine(p)].filter(line => line.trim());
    if (details.length > 7) throw new Error("Check the owner mailing address before sending.");
    for (const line of details) {
      text(line, 46, y, 11, 520);
      y -= 15;
    }
    page.drawLine({ start: { x: 46, y: y - 5 }, end: { x: 566, y: y - 5 }, thickness: 1, color: teal });
    y -= 48;
    for (const [label, value] of accountantRows(p)) {
      const total = label === "Processed ACH Total";
      const font = total ? bold : regular;
      page.drawRectangle({ x: 46, y: y - 11, width: 520, height: 33, color: total ? tint : gray });
      text(label, 59, y, 12, 333, font);
      text(value === null ? "None recorded" : money(value), 400, y, 12, 152, font, (value ?? 0) < 0 ? red : ink, "right");
      y -= 35;
    }
    const box = y - 87;
    page.drawRectangle({ x: 111, y: box, width: 390, height: 86, color: tint, borderColor: teal, borderWidth: 1 });
    text("Suggested 1099-MISC for " + p.year, 111, box + 57, 13, 390, bold, teal, "center");
    text(money(cents(p.net)), 121, box + 19, 25, 370, bold, ink, "center");
  }
  return doc.save();
}

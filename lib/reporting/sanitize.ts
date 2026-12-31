import { ownerReservationGrossVisible } from "../owner-report-visibility";

// One monthly recipient view for the portal, closeout packet, shared links and PDFs.
export function monthlyOwnerCopy(html: string, owner: { name?: string; type?: string }) {
  const eran = ownerReservationGrossVisible(owner);
  const copy = stripReportEditControls(ownerStatementHtml(stripStatementOverview(html), eran, eran, false, eran));
  // Reject unrecognized legacy layouts instead of delivering an admin copy.
  if (!eran && /(?:^|>)[\s]*(?:projected gross|gross rental|gross payout|gross revenue|full.year gross|property performance)\b/i.test(copy)) {
    throw new Error("This statement contains an unsupported gross revenue section. Review the owner copy before delivery.");
  }
  return compactMonthlyProperties(formatSavedDeductions(copy));
}

// Apply to the recipient copy only, including existing saved statements.
// Preserve rows and invoice links verbatim. Unknown layouts are left intact.
function compactMonthlyProperties(html: string) {
  if (!html.includes("statement-month-summary") || html.includes(">Full Year Summary<")) return html;
  const key = (label: string) => cellText(label).toLowerCase().replace(/^mb-tus-cr$/, "mb - tuscan c");
  const sectionPattern = /<section class="property-section">[\s\S]*?<\/section>/g;
  const detailPattern = /<details class="statement-details"[^>]*>[\s\S]*?<\/details>/g;
  const recognized = new Set<string>();
  const groups = new Map<string, { header: string; details: string[]; canonical: boolean }>();
  const propertyKey = (section: string) => key(section.match(/<h2>([^<]+)<\/h2>/)?.[1] ?? "");
  for (const [section] of html.matchAll(sectionPattern)) {
    const name = propertyKey(section);
    const details = section.match(detailPattern);
    if (!name || !details || !section.includes("<summary>Reservations</summary>")) continue;
    // Only reassemble standard sections made up entirely of detail tables after the header.
    if (section.slice(section.indexOf(details[0])).replace(detailPattern, "").trim() !== "</section>") continue;
    const canonical = !/mb-tus-cr/i.test(section.match(/<h2>[^<]+<\/h2>/)?.[0] ?? "");
    const header = section.slice(0, section.indexOf(details[0]));
    const group = groups.get(name) ?? { header, details: [], canonical };
    if (canonical && !group.canonical) Object.assign(group, { header, canonical });
    for (const detail of details) {
      if (/<tbody>\s*<tr><td\b[^>]*\bcolspan="\d+"[^>]*>(?:No reservations found\.|&nbsp;)<\/td><\/tr>\s*<\/tbody>/i.test(detail)) continue;
      group.details.push(detail);
    }
    recognized.add(section);
    groups.set(name, group);
  }
  const seen = new Set<string>();
  const compact = html.replace(sectionPattern, section => {
    const name = propertyKey(section);
    const group = groups.get(name);
    if (!group || !recognized.has(section)) return section;
    if (seen.has(name)) return "";
    seen.add(name);
    if (!group.details.length) return "";
    const order = (detail: string) => detail.includes("<summary>Reservations</summary>") ? 0 : detail.includes("<summary>Owner Stays</summary>") ? 1 : 2;
    return group.header + group.details.sort((a, b) => order(a) - order(b)).join("") + "</section>";
  });
  return compact.replace(/<section class="statement-property-breakdown">[\s\S]*?<\/section>/g, table =>
    table.replace(/<tr\b[^>]*>\s*<th scope="row">([\s\S]*?)<\/th>([\s\S]*?)<\/tr>/g, (row, label, cells) => {
      const group = groups.get(key(label.split("<small")[0]));
      if (!group || group.details.length) return row;
      const values = [...cells.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/g)];
      return values.length && values.every(([, value]) => /^(?:\$0\.00|—|)$/.test(cellText(value))) ? "" : row;
    }));
}

const exclusions = '<small class="net-accommodation-exclusions" style="font-size:0.78em;color:#596362;font-weight:400;white-space:normal">(Excludes cleaning, taxes, channel fees, processing fees, damage insurance &amp; booking fees)</small>';

export function explainNetAccommodation(html: string) {
  return html.replace(/(<dt>(?:<strong>)?Net Accommodation(?: \(Ocean Vacations\))?(?:<\/strong>)?)<\/dt>/i,
    (_, label: string) => label + " " + exclusions + "</dt>");
}

// Adapt older reports on display without rewriting approved snapshots.
export function inlineSavedNetExplanation(html: string) {
  const legacy = /<div class="net-accommodation-note"><strong>Note:<\/strong> Net Accommodation represents [^<]*<\/div>/g;
  if (!legacy.test(html)) return html;
  const clean = html.replace(legacy, "");
  return clean.includes("payout-monthly-lines")
    ? clean.replace(/<dl class="payout-statement-lines payout-monthly-lines"[^>]*>[\s\S]*?<\/dl>/, explainNetAccommodation)
    : explainNetAccommodation(clean);
}

export function stripAnnualCreditDetails(html: string) {
  // Preserve the signed credit explaining the difference between earned net and final payout.
  return html.includes("<dt>Prior-period owner credit</dt>")
    ? html.replace("<dt>Owner net</dt>", "<dt>Net from monthly statements</dt>") : html;
}

function stripBookedNights(html: string) {
  return html.replace(/<div(?: class="(?:property-)?metric")?>\s*<(dt|span)>Booked Nights<\/\1>\s*<(dd|strong)>[^<]*<\/\2>\s*<\/div>/gi, "");
}

export function stripAnnualInternalFees(html: string) {
  return stripAnnualCreditDetails(html).replace(/<!-- annual-admin-paf-start -->[\s\S]*?<!-- annual-admin-paf-end -->/g, "")
    .replace(/<span data-owner-booking-fees="(-?\$[\d,.]+)">[^<]*<\/span>/g, "$1")
    .replace(/<small class="annual-fee-review">[\s\S]*?<\/small>/gi, "");
}

export function stripReportEditControls(html: string) {
  return html
    .replace(/<table\b[^>]*>[\s\S]*?<\/table>/gi, (table) => {
      if (!/<th>\s*Actions\s*<\/th>/i.test(table)) return table;
      return table
        .replace(/(<tfoot>\s*<tr>\s*<th scope="row">Totals<\/th>[\s\S]*?)<td>\s*<\/td>(\s*<\/tr>\s*<\/tfoot>)/gi, "$1$2")
        .replace(/(<tbody>\s*<tr>\s*<td colspan=")(\d+)(")/i,
          (_cell, start: string, count: string, end: string) => `${start}${Math.max(1, Number(count) - 1)}${end}`);
    })
    .replace(/<th>\s*Actions\s*<\/th>/gi, "")
    .replace(/<td\s+class=["']row-actions["'][^>]*>[\s\S]*?<\/td>/gi, "")
    .replace(/<button\b[^>]*data-report-action=["'](?:edit|delete|add-expense)["'][\s\S]*?<\/button>/gi, "");
}

export function annualReportCalendarPeriod(html: string) {
  return inlineSavedNetExplanation(html).replace(/(<header\b[^>]*\bdata-annual-receipt-in-header\b[^>]*>\s*<h1>[^<]*<\/h1>\s*<p>[^<]*<\/p>\s*<span>)Period: \d{2}\/\d{2}\/(\d{4}) - \d{2}\/\d{2}\/\2(<\/span>)/,
    (_match, start: string, year: string, end: string) => `${start}Period: 01/01/${year} - 12/31/${year}${end}`);
}

export function ownerAnnualReportHtml(html: string, _detailed: boolean, _progress: boolean) {
  const gross = /<!-- annual-gross-start -->[\s\S]*?<!-- annual-gross-end -->/;
  const performance = /<!-- annual-progress-start -->[\s\S]*?<!-- annual-progress-end -->/;
  if (!gross.test(html) || !performance.test(html)) return null;
  // Also remove the unmarked reservation sections in previously approved HTML snapshots.
  const ownerCopy = stripBookedNights(stripAnnualInternalFees(annualReportCalendarPeriod(html))).replace(/<section class="property-section"><h2>[^<]* Reservations<\/h2>\s*<div class="table-wrap">\s*<table[\s\S]*?<\/section>/gi, "");
  const ownerWithoutComparisons = ownerCopy
    .replace(/<div data-annual-ach-receipt-row(?:="")?><dt>December statement (?:payout|draft due to Ocean Vacations)<\/dt><dd>[^<]*<\/dd><\/div>/gi, "")
    .replace(/<(tr|th|td) data-annual-statement-comparison>[\s\S]*?<\/\1>/gi, "")
    .replace(/<section class="report-document annual-ach-section">[\s\S]*?<\/section>/gi, (history) => {
      if (!/<th>Statement amount<\/th>/i.test(history)) return history;
      return history.replace(/<tr><th>Full-year statement total<\/th>[\s\S]*?<\/tr>/i, "")
        .replace(/(<tr>\s*<(td|th)>[\s\S]*?<\/\2>\s*)<(?:td|th)>[^<]*<\/(?:td|th)>/gi, "$1");
    });
  const ownerWithoutReservations = ownerWithoutComparisons.replace(/<details class="property-section annual-reservations"(?: open)?>[\s\S]*?<\/details>/gi, "");
  // Annual copies are always net-only, including previously published templates.
  const result = ownerWithoutReservations.replace(gross, "").replace(performance, "");
  if (/(?:^|>)\s*(?:(?:total|actual|projected) )?gross (?:rentals?|payout|revenue)\b/i.test(result)) return null;
  return result;
}

export function removeOwnerPropertyProgress(html: string) {
  return html.replace(/<section(?: id="property-performance")? class="property-performance\b[^"]*"[^>]*>[\s\S]*?<\/section>/gi, "");
}

export function stripStatementOverview(html: string) {
  const statement = removeOwnerPropertyProgress(html)
    .replace(/<!-- owner-statement-gross-start -->[\s\S]*?<!-- owner-statement-gross-end -->/g, "")
    .replace(/<!-- admin-year-gross-start -->[\s\S]*?<!-- admin-year-gross-end -->/g, "")
    .replace(/ data-annual-summary-in-header\b/g, "");
  const overview = /<div class="statement-year-to-date"[^>]*>/g;
  const divTag = /<div\b[^>]*>|<\/div\s*>/gi;
  let cursor = 0;
  let result = "";
  for (const section of statement.matchAll(overview)) {
    if (section.index < cursor) continue;
    divTag.lastIndex = section.index + section[0].length;
    let depth = 1;
    let tag: RegExpExecArray | null;
    while ((tag = divTag.exec(statement))) {
      depth += tag[0].startsWith("</") ? -1 : 1;
      if (depth === 0) {
        result += statement.slice(cursor, section.index);
        cursor = divTag.lastIndex;
        break;
      }
    }
  }
  return result + statement.slice(cursor);
}

export function ownerStatementHtml(html: string, progress: boolean, detailed = false, grossSummary = false, reservationGross = false) {
  const ownerHtml = stripBookedNights(inlineSavedNetExplanation(html));
  const allowedHtml = grossSummary ? ownerHtml : ownerHtml.replace(/<!-- owner-statement-gross-start -->[\s\S]*?<!-- owner-statement-gross-end -->/g, "");
  const visibleHtml = allowedHtml.replace(/<!-- admin-year-gross-start -->[\s\S]*?<!-- admin-year-gross-end -->/g, "")
    .replace(/<(th|td) data-admin-year-gross>[\s\S]*?<\/\1>/g, "");
  const statement = progress ? visibleHtml : removeOwnerPropertyProgress(visibleHtml)
    .replace(/<div class="statement-year-to-date"><!-- eran-year-gross-start -->[\s\S]*?<!-- eran-year-gross-end --><\/div><!-- statement-year-overview-end -->/g, "");
  const metrics = reservationGross ? statement
    : statement
      .replace(/<div class="(?:property-)?metric"><span>Gross payout<\/span>[\s\S]*?<\/div>/gi, "")
      .replace(/<div(?: class="statement-vrbo-total")?><dt>Gross payout<\/dt><dd>[^<]*<\/dd><\/div>/gi, "");
  return metrics
    .replace(/<table\b[^>]*>[\s\S]*?<\/table>/gi, (table) => {
      const headerRow = table.match(/<thead\b[^>]*>[\s\S]*?<\/thead>/i)?.[0]
        || table.match(/<tr\b[^>]*>\s*<th\b[\s\S]*?<\/tr>/i)?.[0] || "";
      const headers = [...headerRow.matchAll(/<th\b[^>]*>([\s\S]*?)<\/th>/gi)];
      const reservationTable = headers.some(([, label]) => /^(?:check[ -]?in|guest name|reservation code|stay)$/i.test(cellText(label)));
      const columns = headers.flatMap(([header, label], index) => {
        const title = cellText(label);
        if (/^gross payout$/i.test(title)) return reservationGross ? [] : [index];
        if (/data-statement-detail/.test(header) && (!reservationGross || !detailed)) return [index];
        return !reservationGross && reservationTable &&
          /^(?:gross rentals?|gross revenue|guest cleaning fees?|cleaning fees?|(?:accommodation|occupancy) taxes?|taxes|(?:vrbo\s*\/\s*website|channel|booking|card processing|credit card processing) fees?|channel commissions?)$/i.test(title)
          ? [index] : [];
      });
      if (!columns.length) return table;
      return table.replace(/<tr\b[^>]*>[\s\S]*?<\/tr>/gi, (row) => {
        let index = 0;
        return row.replace(/<(th|td)\b[^>]*>[\s\S]*?<\/\1>/gi, (cell) => {
          const colspan = cell.match(/\bcolspan="(\d+)"/i);
          const width = Math.max(1, Number(colspan?.[1] || 1));
          const start = index;
          index += width;
          const remaining = width - columns.filter((column) => column >= start && column < index).length;
          if (!remaining) return "";
          return colspan ? cell.replace(colspan[0], `colspan="${remaining}"`) : cell;
        });
      });
    });
}

function escapeAttr(value: string) {
  return value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
}

function cellText(html: string) {
  return html.replace(/<[^>]+>/g, "").replace(/&nbsp;/gi, " ").replace(/\s+/g, " ").trim();
}

export function addTableDataLabels(html: string) {
  return html.replace(/<table\b[^>]*>[\s\S]*?<\/table>/gi, (table) => {
    const headers = [...table.matchAll(/<th\b[^>]*>([\s\S]*?)<\/th>/gi)].map((match) => cellText(match[1]));
    if (!headers.length) return table;
    return table.replace(/<tr\b[^>]*>[\s\S]*?<\/tr>/gi, (row) => {
      if (/<th\b/i.test(row)) return row;
      let index = 0;
      return row.replace(/<td\b([^>]*)>([\s\S]*?)<\/td>/gi, (_full, attrs: string, inner: string) => {
        const colspan = Number(attrs.match(/colspan=["']?(\d+)/i)?.[1] || 1);
        const label = headers[index] || "";
        index += Number.isFinite(colspan) && colspan > 0 ? colspan : 1;
        const empty = cellText(inner) === "";
        const labeled = /\sdata-label=/i.test(` ${attrs}`)
          ? `<td${attrs}>`
          : `<td${attrs} data-label="${escapeAttr(label)}">`;
        if (!empty) return `${labeled.slice(0, -1)}>${inner}</td>`;
        // Only collapse blank fields in mobile cards. Desktop and PDF rows need every column.
        return labeled.replace("<td", "<td data-empty") + inner + "</td>";
      });
    });
  });
}

const deductionLabel = /^(?:pmc(?:\s|$)|property management commission|expenses?\b|property expenses\b|management reimbursements?\b|recurring (?:monthly )?charges?\b|owner[- ]stays?\b|(?:guest )?cleaning fees?\b|vrbo(?:\s*\/\s*(?:website|homeaway))? (?:fees?|commission|cleaning)\b|website fees?\b|booking fees\b)/i;

export const statementChargesHeading = '<div class="statement-charges-heading"><dt>Charges</dt><dd></dd></div>';

// Give saved monthly copies the same deduction labels and signs as new statements.
function formatSavedDeductions(html: string) {
  return html.replace(/<dl class="payout-statement-lines payout-monthly-lines"[^>]*>[\s\S]*?<\/dl>/g, lines => {
    if (!lines.includes("<dt>Cleaning Deduction")) return lines;
    if (!lines.includes('class="statement-charges-heading"')) {
      lines = lines.replace("<div><dt>Property Management Commission (PMC)", match => statementChargesHeading + match);
    }
    return lines.replace("Cleaning Deduction ($500 cap per stay)", "Cleaning Deduction")
      .replace(/(<dt>(?:Cleaning Deduction|Accommodation Taxes|Vrbo \/ Direct Booking Fees|Credit Card Processing Fees|Property Management Commission[^<]*|Cleaning Charged to Owner|Vrbo \/ Direct Fees Charged to Owner|Management Reimbursements|Recurring Charges|Owner Stay Cleaning)<\/dt>\s*<dd[^>]*>)\$0\.00<\/dd>/g,
        (_, prefix) => prefix + "-$0.00</dd>");
  });
}

export function styleReportTables(html: string) {
  html = formatSavedDeductions(html);
  return html.replace(/<table\b([^>]*)>([\s\S]*?)<\/table>/gi, (table, attrs: string, content: string) => {
    if (/\bdata-report-table\b/i.test(attrs)) return table;
    const head = content.match(/<thead\b[^>]*>[\s\S]*?<\/thead>/i)?.[0] || "";
    const deductions = [...head.matchAll(/<th\b[^>]*>([\s\S]*?)<\/th>/gi)]
      .map(([, label]) => deductionLabel.test(cellText(label)));
    const rows = content.replace(/<tr\b([^>]*)>([\s\S]*?)<\/tr>/gi, (_row, rowAttrs: string, cells: string) => {
      const rowLabel = cells.match(/^\s*<(?:th|td)\b[^>]*>([\s\S]*?)<\/(?:th|td)>/i)?.[1] || "";
      let column = 0;
      const styled = cells.replace(/<(th|td)\b([^>]*)>/gi, (cell, tag: string, cellAttrs: string) => {
        const deduction = deductions[column];
        column += Number(cellAttrs.match(/colspan=["']?(\d+)/i)?.[1] || 1);
        return deduction ? `<${tag}${cellAttrs} data-report-deduction>` : cell;
      });
      const total = /^(?:grand )?totals?$/i.test(cellText(rowLabel));
      return `<tr${rowAttrs}${total ? " data-report-total" : ""}>${styled}</tr>`;
    });
    return `<table${attrs} data-report-table>${rows}</table>`;
  }).replace(/<dt>([\s\S]*?)<\/dt>\s*<dd(\s[^>]*)?>/gi, (pair, label: string, attrs = "") =>
    deductionLabel.test(cellText(label)) && !/data-report-deduction/.test(attrs)
      ? pair.replace(/<dd(?=[\s>])/, "<dd data-report-deduction") : pair)
    .replace(/<(dd|td)\b([^>]*)>(?=\s*-\$[\d,]+\.\d\d\s*<\/\1>)/gi, (tag, name, attrs) =>
      /\bdata-report-deduction\b/.test(attrs) ? tag : `<${name}${attrs} data-report-deduction>`);
}

export function prepareSharedReportHtml(html: string, shareId: string) {
  const encodedShareId = encodeURIComponent(shareId);

  return styleReportTables(addTableDataLabels(stripReportEditControls(html))).replace(
    /(href=["'])([^"']*\/api\/invoices\/[a-f\d]{24})(?:\?[^"']*)?(["'])/gi,
    `$1$2?shareId=${encodedShareId}$3`
  );
}

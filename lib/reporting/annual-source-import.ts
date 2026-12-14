import { managedForAccountantYear } from "./owner-schedule";
function readCsv(text: string): string[][] {
  const input = text.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  const delimiter = input.split("\n", 1)[0].includes("\t") ? "\t" : ",";
  const rows: string[][] = [];
  let row: string[] = [];
  let value = "";
  let quoted = false;
  for (let index = 0; index < input.length; index++) {
    const character = input[index];
    if (character === '"' && (quoted || !value)) {
      if (quoted && input[index + 1] === '"') {
        value += '"';
        index++;
      } else {
        quoted = !quoted;
      }
    } else if (!quoted && (character === delimiter || character === "\n")) {
      row.push(value.trim());
      value = "";
      if (character === "\n") {
        if (row.some(Boolean)) rows.push(row);
        row = [];
      }
    } else {
      value += character;
    }
  }
  if (quoted) throw new Error("The file has an unfinished quoted field.");
  row.push(value.trim());
  if (row.some(Boolean)) rows.push(row);
  return rows;
}

function amountInCents(value: string) {
  const input = value.trim().replace(/[$,\s]/g, "").replace(/^\((.*)\)$/, "-$1");
  if (!/^[+-]?\d+(?:\.\d{1,2})?$/.test(input)) return null;
  const amount = Math.round(Number(input) * 100);
  return Number.isSafeInteger(amount) ? amount : null;
}

export type ImportOwner = { _id: string; name: string; properties?: string[]; w9LegalName?: string; w9BusinessName?: string; archived?: boolean };

export function annualOwnerDisplayName(owner: Pick<ImportOwner, "name" | "w9LegalName" | "w9BusinessName">) {
  return owner.w9LegalName?.trim() || owner.w9BusinessName?.trim()
    || owner.name.replace(/^\d[\w./-]*(?:\s+\d+[\w./-]*)?\s+-\s+/, "");
}
export function annualOwnerPickerLabel(owner: Pick<ImportOwner, "name" | "w9LegalName" | "w9BusinessName">) {
  const name = annualOwnerDisplayName(owner);
  const code = owner.name.match(/^(\d[\w./-]*(?:\s+\d+[\w./-]*)?)\s+-\s+/)?.[1];
  return code ? `${code} - ${name}` : name;
}

export function isFormer11315Owner(name: string) {
  return /^113-15\s*-\s*Matthew$/i.test(name.trim());
}

export type ImportTotals = {
  gross: number; cleaning: number; ownerStay: number; taxes: number;
  commission: number; cardFees: number; payout: number; draft: number; scheduled: number; januaryNet: number; januaryRows: number; rows: number;
};
export type AnnualAchEntry = { returned?: string; cleaningSplit?: boolean; statementPeriod?: string; date: string; timestamp: number; kind: "payout" | "draft"; amount: number; pending: boolean };
export type AnnualImport = {
  totals: ImportTotals; owners: Record<string, ImportTotals>; issues: string[]; hasSettlementStatus: boolean;
  achEntries: Record<string, AnnualAchEntry[]>;
};

const empty = (): ImportTotals => ({ gross: 0, cleaning: 0, ownerStay: 0, taxes: 0, commission: 0, cardFees: 0, payout: 0, draft: 0, scheduled: 0, januaryNet: 0, januaryRows: 0, rows: 0 });
const normalize = (value: string) => value.toLowerCase().replace(/[^a-z0-9]/g, "");

export function showsAnnualDirectVrbo(name: string) {
  return ["11313carl", "carlhrichards"].includes(normalize(name));
}
const propertyCode = (value: string) => normalize(value.replace(/^(?:nmb|mb|gc|gcssb)\s*-\s*/i, ""));

export function eligibleForAnnual1099(name: string) {
  return !/^(?:eran maron|all properties)$/i.test(name.trim());
}

export function archivedManagementMonths(name: string, year: number) {
  if (year !== 2026) return undefined;
  const owner = normalize(annualOwnerDisplayName({ name }));
  if (isFormer11315Owner(name) || owner === "matthewbiddington") return { firstMonth: 1, lastMonth: 6 };
  if (owner === "jesse") return { firstMonth: 7, lastMonth: 9 };
  if (owner === "zvikaelya" || owner === "avikaelya") return { firstMonth: 4, lastMonth: 9 };
  if (owner === "morena") return { firstMonth: 1, lastMonth: 9 };
  if (owner === "assaf" || owner === "asaf") return { firstMonth: 1, lastMonth: 8 };
  return undefined;
}

function payoutOwner(owners: ImportOwner[], name: string, property: string) {
  const key = normalize(name);
  const code = propertyCode(property);
  if (code === "11315" && ["mat", "matthew", "matthewbiddington", "biddyrentalsllc"].includes(key)) {
    const matches = owners.filter((owner) => normalize(owner.name) === "11315matthew");
    return matches.length === 1 ? matches[0] : undefined;
  }
  if (code === "4693c" && (key === "asaf" || key === "assaf")) {
    const matches = owners.filter((owner) => /^(?:469c|4693c)ass?af$/.test(normalize(owner.name)));
    return matches.length === 1 ? matches[0] : undefined;
  }
  const confirmedOwner = key === "yzholdings" && code === "3401" ? "3104jacobzroya"
    : key === "kscoastal" && code === "50812" ? "kobi50812"
    : key === "gtigroup" && code === "214" ? "214gtigrouptal" : null;
  if (confirmedOwner) {
    const matches = owners.filter((owner) => normalize(owner.name) === confirmedOwner);
    return matches.length === 1 ? matches[0] : undefined;
  }
  const alias = { "ssk-g": "SSK G REALTY LLC" }[name.toLowerCase()];
  const byName = owners.filter((owner) => normalize(owner.name) === key ||
    (alias && owner.name.toLowerCase() === alias.toLowerCase()) ||
    (key.length >= 3 && owner.name.toLowerCase().split(/[^a-z0-9]+/).includes(key)));
  const exactProperty = code ? owners.filter((owner) =>
    (owner.properties || []).some((listing) => propertyCode(listing) === code)) : [];
  const byProperty = exactProperty.length ? exactProperty : owners.filter((owner) =>
    (owner.properties || []).some((listing) =>
      (/^\d{4,}$/.test(code) && propertyCode(listing.replace(/-\d+$/, "")) === code) ||
      (/^\d+[-/]\d+$/.test(property.trim()) && propertyCode(listing.replace(/(\d[-/]\d+)[NS]$/i, "$1")) === code)));
  if (byName.length === 1 && byProperty.length && !byProperty.includes(byName[0])) return undefined;
  if (byName.length === 1) return byName[0];
  return byProperty.length === 1 ? byProperty[0] : undefined;
}

function yearFromDate(value: string) {
  return value.match(/^(\d{4})-\d{1,2}-\d{1,2}/)?.[1] || value.match(/^\d{1,2}\/\d{1,2}\/(\d{4})/)?.[1] || "";
}

export function dateValue(value: string) {
  const iso = value.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  const us = value.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  const parts = iso ? [iso[1], iso[2], iso[3]] : us ? [us[3], us[1], us[2]] : null;
  return parts ? new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2])).getTime() : NaN;
}

export function annualAchEntries(ownerName: string, year: string, entries: AnnualAchEntry[] = []) {
  if (year !== "2026" || normalize(ownerName) !== "ghorevocabletrust") return entries;
  // User-confirmed payout from ACHPaymentDetail.pdf, omitted from the CSV export.
  const date = "03/04/2026";
  const timestamp = dateValue(date);
  const amount = 517822;
  if (entries.some((entry) => entry.timestamp === timestamp && entry.kind === "payout" && entry.amount === amount)) return entries;
  return [...entries, { date, timestamp, amount, kind: "payout" as const, pending: false }];
}

export function inspectAnnualCsv(text: string, kind: "ach" | "guesty", year: string, owners: ImportOwner[], today = new Date(), assumeReportYearProcessed = false, includeEranAch = false): AnnualImport {
  const rows = readCsv(text);
  const result: AnnualImport = { totals: empty(), owners: {}, issues: [], hasSettlementStatus: false, achEntries: {} };
  let columns: string[] = [];
  let direction = "";
  const seen = new Set<string>();
  const endOfToday = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1).getTime();
  for (const [index, row] of rows.entries()) {
    const first = normalize(row[0] || "");
    if (first === "totalusd" || first === "total" || first === "subtotal") continue;
    if (kind === "ach" && ["payout", "payouts", "draft", "drafts"].includes(first) && row.slice(1).every((item) => !item)) {
      direction = first.startsWith("draft") ? "draft" : "payout";
      continue;
    }
    const header = row.map(normalize);
    if ((kind === "ach" && header.includes("amount") && header.includes("achdate")) ||
        (kind === "guesty" && header.includes("totalpayout") && header.includes("checkindate"))) {
      columns = header;
      result.hasSettlementStatus ||= kind === "ach" && (header.includes("status") || header.includes("settlementstatus"));
      continue;
    }
    if (!columns.length) continue;
    const cell = (...keys: string[]) => {
      const found = keys.map((key) => columns.indexOf(key)).find((column) => column >= 0);
      return found === undefined ? "" : row[found] || "";
    };
    const date = cell(kind === "ach" ? "achdate" : "checkindate");
    const transactionDate = dateValue(date);
    if (!yearFromDate(date) || !Number.isFinite(transactionDate)) {
      result.issues.push(`Row ${index + 1}: date could not be read.`);
      continue;
    }
    const januaryCarryover = kind === "ach" && Number(yearFromDate(date)) === Number(year) + 1 &&
      new Date(transactionDate).getMonth() === 0;
    if (yearFromDate(date) !== year && !januaryCarryover) continue;
    const ownerLabel = cell("owner", "beneficiary");
    const eranLabel = kind === "ach" && ["eran", "eranmaron"].includes(normalize(ownerLabel));
    if (eranLabel && !includeEranAch) continue;
    const property = cell("propertyid", "listingsnickname", "listingnickname", "listing");
    const rentalOwners = kind === "guesty" && property ? owners.filter((candidate) =>
      (candidate.properties || []).some((name) => propertyCode(name) === propertyCode(property))) : [];
    // Resolve a shared property by the management months when the records distinguish the owners.
    const rentalMonth = new Date(transactionDate).getMonth() + 1;
    const managedRentalOwners = rentalOwners.length > 1
      ? rentalOwners.filter((candidate) => {
          const managed = archivedManagementMonths(candidate.name, Number(year));
          return !managed || (rentalMonth >= managed.firstMonth && rentalMonth <= managed.lastMonth);
        })
      : rentalOwners;
    const owner = kind === "ach" ? payoutOwner(owners, ownerLabel, property)
      : managedRentalOwners.length === 1 ? managedRentalOwners[0] : undefined;
    // Eran's separate draft account is excluded from tax reports. Never infer his ACH by property alone.
    if (eranLabel && normalize(owner?.name || "") !== "eranmaron") continue;
    if (owner && !eligibleForAnnual1099(owner.name) && !eranLabel) continue;
    const primaryAmount = amountInCents(cell(kind === "ach" ? "amount" : "totalpayout"));
    if (primaryAmount === null || (kind === "ach" && !direction)) {
      result.issues.push(`Row ${index + 1}: amount or ACH section could not be read.`);
      continue;
    }
    const key = JSON.stringify([direction, row]);
    if (seen.has(key)) {
      result.issues.push(`Row ${index + 1}: repeated source row, held for review.`);
      continue;
    }
    seen.add(key);
    const amounts = empty();
    amounts.rows = 1;
    if (kind === "ach") {
      const status = normalize(cell("settlementstatus", "status"));
      if (/^(?:failed|rejected|returned|cancelled|canceled|voided)$/.test(status)) continue;
      const explicitlySettled = /^(?:settled|completed|paid|posted|success|succeeded|processed)$/.test(status);
      const pending = (januaryCarryover && !explicitlySettled) || (!assumeReportYearProcessed && transactionDate >= endOfToday) || /pending|scheduled|processing/.test(status);
      if (pending) {
        amounts.scheduled = direction === "draft" ? -Math.abs(primaryAmount) : Math.abs(primaryAmount);
        if (januaryCarryover) {
          amounts.januaryNet = amounts.scheduled;
          amounts.januaryRows = 1;
        }
      } else {
        if (status && !/^(?:settled|completed|paid|posted|success|succeeded|processed)$/.test(status)) {
          result.issues.push(`Row ${index + 1}: unrecognized ACH status.`);
          continue;
        }
        amounts[direction as "payout" | "draft"] = Math.abs(primaryAmount);
      }
      if (owner) (result.achEntries[owner._id] ??= []).push({
        date, timestamp: transactionDate, kind: direction as "payout" | "draft", amount: Math.abs(primaryAmount), pending
      });
    } else {
      const amount = (...keys: string[]) => amountInCents(cell(...keys)) || 0;
      const ownerStay = /\bowner[’'s]*\s+stay\b/i.test(cell("guestsname", "guestname"));
      if (ownerStay) {
        amounts.ownerStay = amount("cleaningfare", "cleaningfee");
      } else {
        amounts.gross = primaryAmount;
        amounts.cleaning = amount("cleaningfare", "cleaningfee");
        amounts.taxes = ["citytax", "statetax", "countytax", "occupancytax"].reduce((sum, name) => sum + amount(name), 0);
        amounts.commission = /airbnb/i.test(cell("platform", "source")) ? 0 : amount("channelcommission", "channelfee");
        amounts.cardFees = amount("creditcardfee", "creditcardprocessingfee");
      }
    }
    const add = (target: ImportTotals) => (Object.keys(amounts) as (keyof ImportTotals)[]).forEach((field) => { target[field] += amounts[field]; });
    if (!owner) {
      const reference = [ownerLabel, property].filter(Boolean).join(" / ");
      result.issues.push(`Row ${index + 1}: owner could not be matched${reference ? ` (${reference})` : ""}.`);
    } else {
      add(result.owners[owner._id] ??= empty());
      add(result.totals);
    }
  }
  if (!columns.length) throw new Error(kind === "ach" ? "The ACH export needs Owner, Property ID, Amount and ACH date columns under PAYOUT and DRAFT." : "The reservation export needs TOTAL PAYOUT and CHECK-IN DATE columns.");
  if (kind === "ach" && year === "2026") {
    const ownersForPayment = owners.filter((owner) => normalize(owner.name) === "ghorevocabletrust");
    if (ownersForPayment.length === 1) {
      const ownerId = ownersForPayment[0]._id;
      const entries = result.achEntries[ownerId] ??= [];
      const updated = annualAchEntries(ownersForPayment[0].name, year, entries);
      if (updated !== entries) {
        result.achEntries[ownerId] = updated;
        for (const totals of [result.owners[ownerId] ??= empty(), result.totals]) {
          totals.payout += updated[updated.length - 1].amount;
          totals.rows++;
        }
      }
    }
  }
  return result;
}

// Approved 2026 annual statement adjustments, in cents.
const approved2026AchAdjustments: Record<string, { difference: number; processedNet?: number }> = {
  gsdinvestmentsllc: { difference: -15500, processedNet: 2931381 },
  ghorevocabletrust: { difference: 551083 }
};
const jeff2026Closeout = { difference: -15000, processedNet: 7768012 };

export function forStatement(entry: AnnualAchEntry, year: number, month: number) {
  if (entry.statementPeriod) return entry.statementPeriod === year + "-" + String(month).padStart(2, "0");
  const date = new Date(entry.timestamp);
  const due = new Date(year, month, 1);
  return date.getMonth() === due.getMonth() && date.getFullYear() === due.getFullYear();
}

export function buildOwnerPaymentCheck(year: number, summary: Record<string, number | string> | undefined, entries: AnnualAchEntry[], ownerName = "") {
  const annual = summary?.ownerPayout;
  const december = summary?.statementMonth12;
  const firstMonth = Number(summary?.firstStatementMonth ?? 1);
  const lastMonth = Number(summary?.lastStatementMonth ?? 12);
  const months = Array.from({ length: 12 }, (_, index) => {
    const transactions = entries.filter(entry => forStatement(entry, year, index + 1));
    const statement = summary?.[`statementMonth${index + 1}`];
    const net = transactions.reduce((sum, entry) => entry.pending || entry.returned ? sum : sum + (entry.kind === "draft" ? -entry.amount : entry.amount), 0);
    const historical = summary?.[`historicalLandscapingMonth${index + 1}`];
    const landscaping = typeof historical === "number" ? Math.round(historical * 100) : 0;
    const explained = landscaping > 0 && typeof statement === "number" &&
      transactions.some((entry) => !entry.pending && !entry.returned) && Math.round(statement * 100) - net === landscaping;
    return { statement, net, transactions, landscaping: explained ? landscaping : 0,
      label: new Date(year, index, 1).toLocaleDateString("en-US", { month: "long" }) };
  });
  const decemberPending = lastMonth === 12 && !months[11].transactions.some((entry) => !entry.pending);
  const inScope = months.slice(firstMonth - 1, lastMonth);
  const completed = inScope.flatMap((month) => month.transactions).filter((entry) => !entry.pending && !entry.returned);
  const processedPayout = completed.filter((entry) => entry.kind === "payout").reduce((sum, entry) => sum + entry.amount, 0);
  const processedDraft = completed.filter((entry) => entry.kind === "draft").reduce((sum, entry) => sum + entry.amount, 0);
  const processedNet = processedPayout - processedDraft;
  const payable = typeof annual === "number" && (!decemberPending || typeof december === "number")
    ? Math.round(annual * 100) - (decemberPending && summary?.agreedAnnualPayout !== 1 ? Math.round(Number(december) * 100) : 0) : null;
  const ownerKey = normalize(ownerName);
  // Nicole keeps the verified prior-period excess. Never apply it against December.
  // Check the pre-December ledger independently so a later partial payout remains visible.
  const priorProcessed = processedNet - months[11].net;
  const priorDue = typeof annual === "number" && typeof december === "number"
    ? Math.round(annual * 100) - Math.round(december * 100) : null;
  const ownerCredit = year === 2026 && lastMonth === 12 &&
    ["1463nicole", "1463nicolebrokawwood", "nicolebrokawwood"].includes(ownerKey) &&
    priorProcessed === 6408731 && priorDue === 6379936 ? priorProcessed - priorDue : 0;
  const difference = payable === null || (!completed.length && !entries.some(e => e.returned))
    ? null : processedNet - payable - ownerCredit;
  // The approved $150 closeout applies only to the audited 827B figures.
  const isJeffCloseout = ["827bjeff", "jeffreyrayjones"].includes(ownerKey) &&
    annual === 77635.12 && december === -195 && difference === jeff2026Closeout.difference;
  const jeffDraftSettled = isJeffCloseout && months[11].transactions.some((entry) =>
    !entry.pending && !entry.returned && entry.kind === "draft" && entry.amount === 19500 &&
    entry.timestamp === dateValue("01/05/2027"));
  // Preserve the previously approved GSD adjustment when the exact January draft settles.
  const gsdSettled = ownerKey === "gsdinvestmentsllc" && annual === 29423.81 &&
    december === -45 && priorProcessed === 2931381 && months[11].net === -4500 &&
    months[11].transactions.some(entry => !entry.pending && !entry.returned && entry.kind === "draft" &&
      entry.amount === 4500 && entry.timestamp === dateValue("01/05/2027"));
  const approval = year === 2026
    ? isJeffCloseout
      ? { ...jeff2026Closeout, processedNet: jeff2026Closeout.processedNet - (jeffDraftSettled ? 19500 : 0) }
      : gsdSettled
        ? { ...approved2026AchAdjustments[ownerKey], processedNet: 2931381 - 4500 }
        : approved2026AchAdjustments[ownerKey]
    : undefined;
  const approvedDifference = approval && difference !== null && Math.abs(approval.difference - difference) <= 1 &&
    (approval.processedNet === undefined || approval.processedNet === processedNet) ? approval.difference : 0;
  const reconciled = (ownerCredit > 0 && difference === 0) || approvedDifference !== 0;
  return { annual, december, decemberPending, difference, firstMonth, lastMonth, months, processedNet, reconciled, ownerCredit, approvedDifference };
}

export function accountantOwnerIncluded(owner: ImportOwner & { managementStartMonth?: string }, year: number,
  statements: ReadonlySet<string>, entries: AnnualAchEntry[]) {
  if (!eligibleForAnnual1099(owner.name) || !managedForAccountantYear(owner, year)) return false;
  if (!owner.archived || statements.has(owner._id)) return true;
  return entries.some(entry => !entry.pending && !entry.returned && entry.amount > 0 &&
    (entry.statementPeriod ? entry.statementPeriod.startsWith(year + "-")
      : Array.from({ length: 12 }, (_, index) => index + 1).some(month => forStatement(entry, year, month))));
}

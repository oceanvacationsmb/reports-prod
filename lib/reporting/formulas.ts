import type { AppSettings, CalculatedReservation, CleaningCap, NormalizedReservation, OwnerLike } from "@/lib/types";
import { ownerReservationGrossVisible } from "@/lib/owner-report-visibility";
import { storedPmcFraction } from "@/lib/reporting/rates";

function lower(value: string | undefined) {
  return (value || "").toLowerCase();
}

function hasManualSource(row: NormalizedReservation) {
  const source = lower(row.source);
  const platform = lower(row.platform);
  return source.includes("manual") || platform.includes("manual");
}

function isManualFeeExcludedSource(row: NormalizedReservation) {
  const source = lower(row.source).replace(/\s+/g, "_");
  return ["manual_vrbo", "manual_airbnb", "manual_direct"].some((value) => source.includes(value));
}

export function grossPayout(row: NormalizedReservation) {
  return row.manualTotalPayout != null ? row.manualTotalPayout : row.totalPayout;
}

function findCleaningCap(row: NormalizedReservation, owner: OwnerLike, settings: AppSettings): CleaningCap | undefined {
  const caps = [...(owner.cleaningCaps || []), ...(settings.defaultCleaningCaps || [])].filter((cap) => cap.maxAmount > 0);
  return caps.find((cap) => !cap.property || cap.property.toLowerCase() === row.property.toLowerCase());
}


export function usesPayoutNet(owner: OwnerLike, checkIn: string) {
  return ownerReservationGrossVisible(owner) && checkIn >= "2026-12-01";
}

export function cleaningFee(row: NormalizedReservation, owner: OwnerLike, settings: AppSettings) {
  const limit = ownerReservationGrossVisible(owner) && row.checkIn.startsWith("2026-") ? 500 : Infinity;
  if (row.manualCleaningFare != null) return Math.min(row.manualCleaningFare, limit);
  if (lower(row.status).includes("cancel")) return 0;
  if (/^eran maron$/i.test(owner.name.trim()) && row.checkIn >= "2027-01-01") return 600;
  let cleaning = row.cleaningFare;
  const cap = findCleaningCap(row, owner, settings);
  if (cap) cleaning = Math.min(cleaning, cap.maxAmount);
  return Math.max(0, Math.min(cleaning, limit));
}

export function websiteVrboFee(
  row: NormalizedReservation,
  owner: OwnerLike,
  calculationSource: "reports" | "portal" = "reports"
) {
  if (row.manualWebsiteFee != null) return row.manualWebsiteFee;
  const gross = grossPayout(row);
  const source = lower(row.source);
  const platform = lower(row.platform);

  if (calculationSource === "portal" && !usesPayoutNet(owner, row.checkIn)) {
    if (isManualFeeExcludedSource(row)) return 0;
    if (hasManualSource(row)) {
      const base = row.preCancellationHostPayout > 0 ? row.preCancellationHostPayout : gross;
      return base * 0.01 + 0.3;
    }
    if (source.includes("website")) return gross * 0.01 + 0.3;
    if (platform.includes("homeaway")) return row.channelCommission;
    return 0;
  }

  if (hasManualSource(row)) {
    if (isManualFeeExcludedSource(row)) return 0;
    if (source.includes("manual") && !row.channelCommission && gross > 0) return gross * 0.01 + 0.3;
  }

  if (source.includes("website")) return gross * 0.01 + 0.3;
  if (owner.type === "draft" && platform.includes("homeaway")) return row.channelCommission;
  return 0;
}

export function taxes(row: NormalizedReservation) {
  return row.rowTaxTotal;
}

type PmcOwner = Pick<OwnerLike, "name" | "type" | "percent" | "splitOwnerPercent">;

export function pmcPercent(owner: PmcOwner, effectiveDate?: string) {
  if (owner.type === "split") return 1 - (owner.splitOwnerPercent || 0) / 100;
  // Statements recognize stays by check-in date, not by when the report is opened.
  if (owner.name.trim().toUpperCase() === "ERAN MARON" && effectiveDate && /^\d{4}-\d{2}-\d{2}$/.test(effectiveDate.slice(0, 10)) && Number.isFinite(Date.parse(effectiveDate))) {
    return effectiveDate.slice(0, 10) < "2027-01-01" ? 0.12 : 0.1;
  }
  return storedPmcFraction(owner.percent);
}

export function pmcRateLabel(owner: PmcOwner, startDate: string, endDate = startDate, fractionDigits?: number) {
  const format = new Intl.NumberFormat("en-US", { style: "percent", maximumFractionDigits: fractionDigits ?? 4,
    minimumFractionDigits: fractionDigits ?? 0 });
  return [...new Set([pmcPercent(owner, startDate), pmcPercent(owner, endDate)])].map(rate => format.format(rate)).join(" / ");
}

export function netAccommodationDraft(
  row: NormalizedReservation,
  owner: OwnerLike,
  settings: AppSettings,
  calculationSource: "reports" | "portal" = "reports"
) {
  const websiteFee = websiteVrboFee(row, owner, calculationSource);
  // Eran's saved net can still reflect the platform cleaning fee. Derive
  // the commission base from the agreed deductions, including refund credits.
  if (usesPayoutNet(owner, row.checkIn)) {
    const cents = (value: number) => Math.round(value * 100);
    return (cents(grossPayout(row)) - cents(cleaningFee(row, owner, settings)) -
      cents(taxes(row)) - cents(websiteFee) - cents(row.feeCreditCard)) / 100;
  }
  if (row.manualAccommodation != null) {
    return Math.max(0, row.manualAccommodation);
  }

  const net =
    grossPayout(row) -
    cleaningFee(row, owner, settings) -
    taxes(row) +
    row.lengthOfStayDiscount -
    websiteFee -
    row.feeCreditCard -
    row.airbnbResolutionCenter;
  return Math.max(0, net);
}

export function netAccommodationPayout(
  row: NormalizedReservation,
  owner: OwnerLike,
  settings: AppSettings,
  calculationSource: "reports" | "portal" = "reports"
) {
  const cleaning = cleaningFee(row, owner, settings);
  const taxTotal = taxes(row);
  const websiteFee = websiteVrboFee(row, owner, calculationSource);
  if (row.manualAccommodation != null) {
    return Math.max(0, row.manualAccommodation);
  }
  if (row.manualTotalPayout != null) {
    return Math.max(0, grossPayout(row) - cleaning - taxTotal - websiteFee - row.feeCreditCard);
  }
  const payoutRegular = row.accommodationFare - row.markup + row.lengthOfStayDiscount;
  const payoutFeeLoad = cleaning + taxTotal + websiteFee + row.feeCreditCard;

  if (row.totalPayout - payoutRegular < payoutFeeLoad) {
    return Math.max(0, row.totalPayout - cleaning - taxTotal - websiteFee - row.feeCreditCard);
  }

  return Math.max(0, payoutRegular);
}

export function expectedPayoutDate(checkOut: string) {
  const date = new Date(checkOut);
  if (Number.isNaN(date.getTime())) return "";
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 5)).toISOString().slice(0, 10);
}

export function ownerStayCleaningFee(owner: OwnerLike, property: string, reservationCleaning = 0) {
  const key = (value: string) => value.toLowerCase().replace(/[^a-z0-9]/g, "").replace(/(1704)perrin$/, "$1").replace(/(1705)holly$/, "$1");
  const assigned = owner.propertyOwnerStayCleaningFees?.find((item) => key(item.property) === key(property));
  if (assigned) return Math.max(0, Number(assigned.amount) || 0);
  const configured = Math.max(0, Number(owner.cleaningFee) || 0);
  return configured > 0 ? configured : Math.max(0, Number(reservationCleaning) || 0);
}

export function calculateReservation(
  row: NormalizedReservation,
  owner: OwnerLike,
  settings: AppSettings,
  options: { expenses?: number; calculationSource?: "reports" | "portal" } = {}
): CalculatedReservation {
  const calculationSource = options.calculationSource || "reports";
  const isOwnerStay = /\bowner(?:['’]?s)?\s+stay\b/i.test(row.guestName);
  const cleaning = isOwnerStay
    ? row.manualCleaningFare != null
      ? Math.max(0, row.manualCleaningFare)
      : ownerStayCleaningFee(owner, row.property, row.cleaningFare)
    : cleaningFee(row, owner, settings);
  const websiteFee = websiteVrboFee(row, owner, calculationSource);
  const netAccommodation = isOwnerStay
    ? 0
    : owner.type === "payout" || owner.type === "split"
      ? netAccommodationPayout(row, owner, settings, calculationSource)
      : netAccommodationDraft(row, owner, settings, calculationSource);
  const percent = pmcPercent(owner, row.checkIn);
  const calculatedPmc = netAccommodation * percent;
  const deriveFromGross = !isOwnerStay && usesPayoutNet(owner, row.checkIn);
  // Recalculate values saved from the old net, preserving independent PMC overrides.
  const staleNet = deriveFromGross && row.manualAccommodation != null && row.manualAccommodation !== netAccommodation;
  const stalePmc = staleNet && row.manualPmc != null &&
    Math.round(row.manualPmc * 100) === Math.round(row.manualAccommodation! * percent * 100);
  const pmc = stalePmc ? calculatedPmc : row.manualPmc ?? calculatedPmc;
  const calculatedOwnerPayoutBeforeExpenses = isOwnerStay
    ? -cleaning
    : owner.type === "split"
      ? netAccommodation * ((owner.splitOwnerPercent || 0) / 100)
      : netAccommodation - pmc;
  const ownerPayoutBeforeExpenses = row.manualOwnerPayout != null ? row.manualOwnerPayout : calculatedOwnerPayoutBeforeExpenses;
  const ownerPayout = isOwnerStay
    ? ownerPayoutBeforeExpenses - (options.expenses || 0)
    : owner.type === "split"
      ? ownerPayoutBeforeExpenses - (options.expenses || 0)
      : netAccommodation - pmc - (options.expenses || 0);

  return {
    ...row,
    ...(staleNet ? { manualAmountDue: undefined } : {}),
    grossPayout: isOwnerStay ? 0 : grossPayout(row),
    cleaning,
    websiteVrboFee: deriveFromGross ? Math.round(websiteFee * 100) / 100 : websiteFee,
    taxes: taxes(row),
    netAccommodation,
    pmcPercent: percent,
    pmc,
    ownerPayoutBeforeExpenses,
    ownerPayout,
    expectedPayoutDate: row.manualExpectedPayoutDate || expectedPayoutDate(row.checkOut),
    isOwnerStay
  };
}

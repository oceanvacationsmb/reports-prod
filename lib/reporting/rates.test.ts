import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { calculateReservation, pmcPercent, pmcRateLabel } from "@/lib/reporting/formulas";
import { datedCleaningCost, cleaningCostUpdate } from "@/lib/reporting/cleaning-costs";
import {
  RateInputError,
  normalizeOwnerRateInput,
  percentPointsFromInput,
  pmcFractionFromInput,
  storedPmcFraction
} from "@/lib/reporting/rates";
import type { AppSettings, NormalizedReservation, OwnerLike } from "@/lib/types";

const settings: AppSettings = { guestyCacheTtlMinutes: 30, defaultCleaningCaps: [] };

function stay(net: number): NormalizedReservation {
  return {
    id: `stay-${net}`,
    property: "NMB - 1501",
    guestName: "Test",
    checkIn: "2026-11-17",
    checkOut: "2026-11-22",
    nights: 5,
    source: "airbnb",
    platform: "airbnb",
    confirmationCode: "TEST",
    status: "confirmed",
    totalPayout: net,
    accommodationFare: net,
    cleaningFare: 0,
    markup: 0,
    channelCommission: 0,
    preCancellationHostPayout: 0,
    feeCreditCard: 0,
    lengthOfStayDiscount: 0,
    airbnbResolutionCenter: 0,
    manualAccommodation: net,
    taxesCombined: 0,
    taxCity: 0,
    taxState: 0,
    taxCounty: 0,
    taxOccupancy: 0,
    taxGtc: 0,
    invoiceItemsTaxCombined: 0,
    detailedTaxesCombined: 0,
    rowTaxTotal: 0,
    invoiceItemsRaw: [],
    raw: {}
  };
}

function owner(percent: number): OwnerLike {
  return { name: "SSK G REALTY LLC", type: "payout", percent };
}

describe("PMC rate input", () => {
  it("keeps stored fractions and converts percent-style entries to the same fraction", () => {
    assert.equal(pmcFractionFromInput(0.12), 0.12);
    assert.equal(pmcFractionFromInput("0.12"), 0.12);
    assert.equal(pmcFractionFromInput(0.1), 0.1);
    assert.equal(pmcFractionFromInput(0.15), 0.15);
    assert.equal(pmcFractionFromInput(1), 1);
    assert.equal(pmcFractionFromInput(12), 0.12);
    assert.equal(pmcFractionFromInput("12"), 0.12);
    assert.equal(pmcFractionFromInput("12%"), 0.12);
    assert.equal(pmcFractionFromInput("1%"), 0.01);
    assert.equal(pmcFractionFromInput("100%"), 1);
    assert.equal(storedPmcFraction(0.12), 0.12);
    assert.equal(storedPmcFraction(0.15), 0.15);
    assert.equal(storedPmcFraction(12), 0.12);
    assert.equal(storedPmcFraction(15), 0.15);
  });

  it("rejects a rate above 100%", () => {
    assert.throws(() => pmcFractionFromInput(101), RateInputError);
    assert.throws(() => pmcFractionFromInput("120%"), RateInputError);
    assert.throws(() => pmcFractionFromInput(-1), RateInputError);
  });

  it("leaves sales fee and split percents on the percent-point scale", () => {
    assert.equal(percentPointsFromInput(5, "Sales fee percent"), 5);
    assert.equal(percentPointsFromInput("12%", "Sales fee percent"), 12);
    assert.equal(percentPointsFromInput(50, "Split owner percent"), 50);
    assert.throws(() => percentPointsFromInput(120, "Sales fee percent"), RateInputError);
    const normalized = normalizeOwnerRateInput({ percent: "12%", salesFeePercent: "5%", splitOwnerPercent: 50 });
    assert.deepEqual(normalized, { percent: 0.12, salesFeePercent: 5, splitOwnerPercent: 50 });
  });

  it("charges 12% whether the stored PMC rate is 0.12 or 12", () => {
    const row = stay(10190);
    const fromFraction = calculateReservation(row, owner(0.12), settings);
    const fromWholeNumber = calculateReservation(row, owner(12), settings);
    const fromExistingFifteen = calculateReservation(stay(1000), owner(0.15), settings);
    assert.equal(fromFraction.pmc, 1222.8);
    assert.equal(fromWholeNumber.pmc, 1222.8);
    assert.equal(fromFraction.ownerPayout, 10190 - 1222.8);
    assert.equal(pmcPercent(owner(0.12)), 0.12);
    assert.equal(pmcPercent(owner(12)), 0.12);
    assert.equal(fromExistingFifteen.pmc, 150);
    assert.ok(Math.abs(pmcPercent({ name: "Split", type: "split", splitOwnerPercent: 80, percent: 12 }) - 0.2) < 0.000001);
  });
});

describe("Eran's effective PMC schedule", () => {
  const eran: OwnerLike = { name: "ERAN MARON", type: "draft", percent: 0.12 };
  it("keeps historical stays at 12% even when the stored base rate is later changed", () => {
    for (const percent of [0.12, 0.1, 12, 10]) {
      assert.equal(pmcPercent({ ...eran, percent }, "2026-12-31"), 0.12);
      assert.equal(pmcPercent({ ...eran, percent }, "2025-01-01"), 0.12);
      assert.equal(pmcPercent({ ...eran, percent }, "2027-01-01"), 0.1);
      assert.equal(pmcPercent({ ...eran, percent }, "2028-06-15"), 0.1);
    }
  });
  it("uses check-in date for December stays checking out in January", () => {
    const december = calculateReservation({ ...stay(1000), checkIn: "2026-12-31", checkOut: "2027-01-03" }, eran, settings);
    const january = calculateReservation({ ...stay(1000), totalPayout: 1600, checkIn: "2027-01-01", checkOut: "2027-01-03" }, eran, settings);
    assert.equal(december.pmc, 120); assert.equal(december.pmcPercent, 0.12);
    assert.equal(january.pmc, 100); assert.equal(january.pmcPercent, 0.1);
    assert.equal(january.ownerPayout, 900);
  });
  it("does not alter manual PMC overrides, owner stays, other owners or split contracts", () => {
    assert.equal(calculateReservation({ ...stay(1000), checkIn: "2027-01-01", manualPmc: 77 }, eran, settings).pmc, 77);
    assert.equal(calculateReservation({ ...stay(1000), checkIn: "2027-01-01", guestName: "OWNER STAY" }, eran, settings).pmc, 0);
    assert.equal(pmcPercent(owner(0.12), "2027-01-01"), 0.12);
    assert.ok(Math.abs(pmcPercent({ ...eran, type: "split", splitOwnerPercent: 80 }, "2027-01-01") - 0.2) < 0.000001);
    assert.equal(pmcPercent({ ...eran, name: " eran maron " }, "2027-01-01"), 0.1);
    assert.equal(pmcPercent(eran, "not-a-date"), 0.12);
  });
  it("labels historical, future and mixed-period reports with their actual rates", () => {
    assert.equal(pmcRateLabel(eran, "2026-01-01", "2026-12-31"), "12%");
    assert.equal(pmcRateLabel(eran, "2027-01-01", "2027-12-31"), "10%");
    assert.equal(pmcRateLabel(eran, "2026-12-01", "2027-01-31"), "12% / 10%");
    assert.equal(pmcRateLabel(eran, "2027-01-01", "2027-12-31", 2), "10.00%");
    assert.equal(eran.percent, 0.12);
  });
});

describe("dated cleaning charges and private costs", () => {
  const eran: OwnerLike = { name: "ERAN MARON", type: "draft", cleaningFee: 500 };
  it("charges 600 from 2027, preserves historical charges, manual overrides and owner stays", () => {
    const row = { ...stay(1000), cleaningFare: 500 };
    assert.equal(calculateReservation(row, eran, settings).cleaning, 500);
    assert.equal(calculateReservation({ ...row, checkIn: "2027-01-01" }, eran, settings).cleaning, 600);
    assert.equal(calculateReservation({ ...row, checkIn: "2028-01-01" }, eran, settings).cleaning, 600);
    assert.equal(calculateReservation({ ...row, checkIn: "2027-01-01", manualCleaningFare: 525 }, eran, settings).cleaning, 525);
    assert.equal(calculateReservation({ ...row, checkIn: "2027-01-01", guestName: "OWNER STAY" }, eran, settings).cleaning, 500);
    assert.equal(calculateReservation({ ...row, checkIn: "2027-01-01", status: "canceled" }, eran, settings).cleaning, 0);
    assert.equal(calculateReservation({ ...row, checkIn: "2027-01-01" }, { ...eran, name: "Other" }, settings).cleaning, 500);
  });
  it("uses 325 before 2027, 400 afterwards and retains later dated increases", () => {
    const property = { name: "Example", cleaningCost: 400, cleaningCostHistory: [{ effectiveFrom: "2028-01-01", amount: 450 }] };
    assert.equal(datedCleaningCost(eran, property, "2026-12-31"), 325);
    assert.equal(datedCleaningCost(eran, property, "2027-01-01"), 400);
    assert.equal(datedCleaningCost(eran, property, "2028-01-01"), 450);
    assert.equal(datedCleaningCost({ name: "Other" }, { ...property, cleaningCost: 200 }, "2027-01-01"), 200);
    assert.equal(datedCleaningCost(eran, { ...property, cleaningCostHistory: [{ effectiveFrom: "2027-01-01", amount: 0 }] }, "2027-01-01"), 0);
  });
  it("writes one effective year atomically without replacing older or future rates", () => {
    const update = cleaningCostUpdate("Example", 2027, 400).updateOne;
    assert.equal(update.upsert, true);
    assert.deepEqual(update.update[0].$set.cleaningCostHistory.$concatArrays[0].$filter?.cond, { $ne: ["$$rate.effectiveFrom", "2027-01-01"] });
    assert.deepEqual(update.update[0].$set.cleaningCostHistory.$concatArrays[1], { $literal: [{ effectiveFrom: "2027-01-01", amount: 400 }] });
    assert.equal("cleaningCost" in update.update[0].$set, false);
  });
});

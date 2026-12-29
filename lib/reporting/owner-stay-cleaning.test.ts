import assert from "node:assert/strict";
import { test } from "node:test";
import { calculateReservation } from "./formulas";
import { normalizeReservation } from "./normalize";
import { buildOwnerReport } from "./reports";
import type { AppSettings, OwnerLike } from "@/lib/types";

const settings: AppSettings = { guestyCacheTtlMinutes: 30, defaultCleaningCaps: [] };
const owner: OwnerLike = { name: "Test owner", type: "payout", percent: 0.15, cleaningFee: 0 };
const reservation = () => normalizeReservation({
  _id: "owner-stay-test", listing: { nickname: "MB - 4765" }, guest: { fullName: "OWNER STAY" },
  confirmationCode: "GY-LGpRQ3KX", status: "confirmed", checkInDate: "2026-12-14", checkOutDate: "2026-12-16",
  money: { fareCleaning: 125, fareAccommodation: 0, hostPayout: 125 }
});

test("4765 December owner stay keeps the $125 reservation cleaning charge with no default fee", () => {
  const row = calculateReservation(reservation(), owner, settings);
  assert.equal(row.isOwnerStay, true);
  assert.equal(row.cleaning, 125);
  assert.equal(row.ownerPayoutBeforeExpenses, -125);
  assert.equal(row.ownerPayout, -125);
  assert.equal(row.grossPayout, 0);
  assert.equal(row.netAccommodation, 0);
  assert.equal(row.pmc, 0);
});
test("December statement shows the owner-stay charge once and deducts it without rental income", () => {
  const report = buildOwnerReport({ ...owner, properties: ["MB - 4765"] }, [reservation()], [], settings,
    { reportKey: "statement", month: 12, year: 2026 });
  assert.equal(report.summary.ownerStay, 125);
  assert.equal(report.summary.ownerPayout, -125);
  assert.equal(report.summary.netAccommodation, 0);
  assert.equal(report.summary.expenses, 0);
  assert.match(report.html, /OWNER STAY/);
  assert.match(report.html, /\$125\.00/);
});
test("explicit property waiver, configured fees, and manual cleaning overrides still take precedence", () => {
  const waive = { ...owner, propertyOwnerStayCleaningFees: [{ property: "MB - 4765", amount: 0 }] };
  assert.equal(calculateReservation(reservation(), waive, settings).cleaning, 0);
  assert.equal(calculateReservation(reservation(), { ...owner, cleaningFee: 150 }, settings).cleaning, 150);
  assert.equal(calculateReservation({ ...reservation(), manualCleaningFare: 0 }, owner, settings).cleaning, 0);
  assert.equal(calculateReservation({ ...reservation(), manualCleaningFare: 100 }, owner, settings).cleaning, 100);
});
test("missing cleaning never treats a payout as a cleaning charge; regular guest calculation stays unchanged", () => {
  assert.equal(calculateReservation({ ...reservation(), cleaningFare: 0 }, owner, settings).cleaning, 0);
  const guest = calculateReservation({ ...reservation(), guestName: "Test guest" }, owner, settings);
  assert.equal(guest.isOwnerStay, false);
  assert.equal(guest.cleaning, 125);
});

import assert from "node:assert/strict";
import test from "node:test";
import { buildOwnerReport, recurringExpenses } from "@/lib/reporting/reports";
import type { OwnerLike } from "@/lib/types";

const owner: OwnerLike = {
  name: "827",
  type: "draft",
  recurringCharges: [{ label: "Pest control", amount: 45 }],
  dateRangeRecurringCharges: [
    { label: "Pool cleaning", amount: 250, startDate: "2026-03-01", endDate: "2026-10-31", schedule: "annual" },
    { label: "Pool cleaning", amount: 150, startDate: "2026-11-01", endDate: "2027-02-28", schedule: "annual" },
    { label: "Landscaping", amount: 90, startDate: "2026-04-01", endDate: "2026-10-31", schedule: "annual" },
    { label: "Landscaping", amount: 45, startDate: "2026-11-01", endDate: "2027-03-31", schedule: "annual" }
  ]
};

test("827 has exactly three charges per month, including across New Year", () => {
  const rows = recurringExpenses(owner, "2028-01-01", "2028-12-31", true);
  assert.equal(rows.length, 36);
  for (let month = 1; month <= 12; month++) {
    const amounts = Object.fromEntries(rows.filter((row) => row.month === month).map((row) => [row.type, row.amount]));
    assert.deepEqual(amounts, {
      "Pest control": 45,
      "Pool cleaning": month >= 3 && month <= 10 ? 250 : 150,
      Landscaping: month >= 4 && month <= 10 ? 90 : 45
    });
  }
});

test("adjusting or removing a recurring charge only changes its statement month", () => {
  const start = "2026-01-01";
  const end = "2026-12-31";
  const rows = recurringExpenses(owner, start, end, true);
  const key = (month: number, label: string) =>
    rows.find((row) => row.month === month && row.type === label)!._id!.split(":")[1];
  const adjusted = {
    ...owner,
    recurringStatementOverrides: {
      [key(11, "Pool cleaning")]: { amount: 50 },
      [key(11, "Pest control")]: { deleted: true }
    }
  };
  const statement = recurringExpenses(adjusted, start, end, true);
  assert.equal(statement.find((row) => row.month === 10 && row.type === "Pool cleaning")?.amount, 250);
  assert.equal(statement.find((row) => row.month === 11 && row.type === "Pool cleaning")?.amount, 50);
  assert.equal(statement.find((row) => row.month === 12 && row.type === "Pool cleaning")?.amount, 150);
  assert.equal(statement.filter((row) => row.type === "Pest control").length, 11);
  assert.equal(recurringExpenses(adjusted, start, end).find((row) => row.month === 11 && row.type === "Pool cleaning")?.amount, 150);
});

test("120-14 starts in January 2027 and bills one pool rate per month", () => {
  const account: OwnerLike = {
    name: "120-14-Lora Sullins",
    type: "draft",
    recurringCharges: [{ label: "Pest Control", amount: 50 }],
    dateRangeRecurringCharges: [
      { label: "Pool Cleaning", amount: 150, startDate: "2026-11-01", endDate: "2027-02-28", schedule: "monthly" },
      { label: "Pool Cleaning", amount: 250, startDate: "2026-03-31", endDate: "2027-10-31", schedule: "monthly" }
    ]
  };
  assert.deepEqual(recurringExpenses(account, "2026-01-01", "2026-12-31", true), []);
  for (const year of [2027, 2028]) {
    const charges = recurringExpenses(account, `${year}-01-01`, `${year}-12-31`, true);
    for (let month = 1; month <= 12; month++) {
      const monthly = charges.filter((row) => row.month === month);
      assert.equal(monthly.length, 2);
      assert.equal(monthly.reduce((sum, row) => sum + row.amount, 0), month >= 3 && month <= 10 ? 300 : 200);
    }
  }
});

const mike: OwnerLike = {
  name: "204-27 - Mike",
  type: "payout",
  properties: ["NMB - 204-27N"],
  monthlyRecurringCharges: [{ month: 1, label: "Pest Control", amount: 45 }],
  dateRangeRecurringCharges: [
    ...owner.dateRangeRecurringCharges!.map(line => line.label === "Landscaping" && line.amount === 45
      ? { ...line, amount: 0 } : line),
    { label: "Pest Control", amount: 45, startDate: "2026-07-01", endDate: "2026-11-30", schedule: "monthly" }
  ]
};

test("204-27 bills one pest service during the 2026 overlap and keeps seasonal rates", () => {
  for (const schedule of ["monthly", undefined] as const) {
    const account = { ...mike, dateRangeRecurringCharges: mike.dateRangeRecurringCharges!.map(line =>
      line.label === "Pest Control" ? { ...line, schedule } : line) };
    for (const month of [7, 8, 9, 10, 11, 12]) {
      const start = "2026-" + String(month).padStart(2, "0") + "-01";
      const lines = recurringExpenses(account, start, start, true);
      assert.deepEqual(lines.filter(line => line.type === "Pest Control").map(line => line.amount), [45]);
      assert.equal(lines.reduce((sum, line) => sum + line.amount, 0), month <= 10 ? 385 : 195);
    }
    const year = recurringExpenses(account, "2026-07-01", "2026-12-31", true);
    assert.equal(year.reduce((sum, line) => sum + line.amount, 0), 1930);
  }
});

test("keeps other owners, different services and the only active pest rule intact", () => {
  const october = (account: OwnerLike) => recurringExpenses(account, "2026-10-01", "2026-10-31", true);
  assert.equal(october({ ...mike, name: "Another owner" }).length, 4);
  assert.equal(october({ ...mike, monthlyRecurringCharges: [] }).length, 3);
  assert.equal(october({ ...mike, monthlyRecurringCharges: [{ month: 1, label: "Other service", amount: 45 }] }).length, 4);
  const monthly = october(mike).find(row => row.notes === "Monthly recurring charge")!;
  const overrides = { [monthly._id!.slice("recurring:".length)]: { deleted: true } };
  assert.equal(october({ ...mike, recurringStatementOverrides: overrides }).filter(line => line.type === "Pest Control").length, 1);
});

test("120-14 December setup expenses appear once without starting recurring charges early", () => {
  const property = "GCSSB - 120B-14";
  const account: OwnerLike = { name: "120-14-LORA SULLINS", type: "draft", properties: [property],
    recurringCharges: [{ label: "Pest Control", amount: 50 }] };
  const purchase = { ownerId: "example", property, type: "Purchase", month: 12, year: 2026, amount: 123.45 };
  const settings = { guestyCacheTtlMinutes: 30, defaultCleaningCaps: [] };
  for (const month of [12, undefined]) {
    const report = buildOwnerReport(account, [], [purchase, { ...purchase, month: 11 }], settings,
      { reportKey: "statement", year: 2026, month, lockedMonths: [] });
    assert.equal(report.summary.expenses, 123.45);
    assert.equal(report.summary.draftDue, 123.45);
    assert.equal(report.summary.recurringCharges, 0);
    assert.match(report.html, /Purchase/);
  }
});

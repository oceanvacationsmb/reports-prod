import { managedForAccountantYear } from "./owner-schedule";
import { accountantIdLine, accountantPdf, accountantRows, type AccountantPage } from "./accountant-pdf";
import { PDFArray, PDFRawStream, decodePDFRawStream, PDFDocument as AccountantDocument } from "pdf-lib";
import { ownerGrossSummaryVisible, ownerReportVisibility } from "@/lib/owner-report-visibility";
import { annualPaymentReceiptHtml } from "./annual-payment-receipt";
import assert from "node:assert/strict";
import { checkMikeReconciliation, checkStatementCopy } from "./statement-review";
import { frozenStatementHtml } from "./reports";
import { describe, it } from "node:test";

function close(actual: unknown, expected: number) {
  assert.equal(typeof actual, "number");
  assert.ok(Math.abs(Number(actual) - expected) < 0.001, `${actual} is not within 0.001 of ${expected}`);
}
import { buildAdminIncomeData, buildOwnerReport, buildSummaryReport, layoutSavedStatement, layoutSavedMonthlyReport, restoreArchivedStatementInvoices, samePerformanceProperty, ownerStatementPropertyVisible } from "@/lib/reporting/reports";

it("shows saved statement deductions as negatives and expense credits as positive", () => {
  const fields = [["Gross Payout", "$1,960.00"], ["Cleaning", "$500.00"], ["Website Vrbo Fee", "$30.00"],
    ["PMC", "$235.20"], ["Recurring Charges", "$0.00"], ["Expenses", "-$25.00"], ["Owner Payout", "$829.80"]];
  const metrics = fields.map(([label, value]) => `<div class="metric"><span>${label}</span><strong>${value}</strong></div>`).join("");
  const html = layoutSavedStatement(`<article class="report-document"><section class="metric-grid">${metrics}</section></article>`, 11);
  assert.match(html, /Cleaning fees<\/dt><dd>-\$500\.00/);
  assert.match(html, /VRBO\/Website Fee<\/dt><dd>-\$30\.00/);
  assert.match(html, /PMC<\/dt><dd>-\$235\.20/);
  assert.match(html, /Recurring charges<\/dt><dd>\$0\.00/);
  assert.match(html, /Management Reimbursements<\/dt><dd>\$25\.00/);
  assert.match(html, /Net To Owner<\/dt><dd>\$829\.80/);
});
import { ownerReportReservationQuery, reservationQueryForPeriod } from "@/lib/reporting/reservation-query";
import { ownerPortalProperties, ownerStatementAssignedProperties } from "@/lib/reporting/report-options";
import { traceReservations } from "@/lib/reporting/reservation-trace";
import { accountantOwnerIncluded, buildOwnerPaymentCheck, dateValue } from "@/lib/reporting/annual-source-import";
import { monthlyOwnerCopy, prepareSharedReportHtml, ownerAnnualReportHtml, ownerStatementHtml, stripReportEditControls } from "@/lib/reporting/sanitize";
import { cleaningAccount, eranCleaningReminderPeriod } from "@/lib/eran-cleaning";
import type { AppSettings, NormalizedReservation, OwnerLike, PropertyLike } from "@/lib/types";

const settings: AppSettings = { guestyCacheTtlMinutes: 30, defaultCleaningCaps: [] };

it("traces the old 400A independently of its replacement and identifies deleted overrides", () => {
  const owner: OwnerLike = { name: "ERAN MARON", type: "draft", percent: 0.12, properties: ["NMB - 400ANEW"] };
  const rows = [reservation("NMB - 400A", 1000, "2026-12-23", 1), reservation("NMB - 400ANEW", 2000, "2026-12-24", 2)];
  const trace = traceReservations(owner, rows, [], settings, "NMB - 400A", 2026);
  assert.equal(trace.sourceRows, 2); assert.equal(trace.propertyMatches, 1);
  assert.equal(trace.months[11].sourceCount, 1); assert.equal(trace.months[11].liveStatementCount, 1);
  assert.equal(trace.reservations.length, 1); assert.equal(trace.reservations[0].property, "NMB - 400A");
  assert.equal(traceReservations(owner, rows, [{ reservationId: rows[0].id, deleted: true }], settings, "NMB - 400A", 2026).months[11].afterOverrides, 0);
  assert.equal(traceReservations(owner, rows, [], settings, "NMB - 400A", 2025).propertyMatches, 0);
});

it("keeps Eran's retired 400A reservations separate from 400ANEW after removing its active assignment", () => {
  const owner: OwnerLike = { name: "ERAN MARON", type: "draft", percent: 0.12, properties: ["NMB - 400ANEW"] };
  assert.equal(ownerStatementPropertyVisible(owner, "NMB - 400A"), true);
  assert.equal(samePerformanceProperty("NMB - 400A", "NMB - 400ANEW"), false);
  assert.equal(ownerStatementPropertyVisible(owner, "NMB - 400B"), false);
  assert.deepEqual(ownerPortalProperties(owner), ["NMB - 400ANEW"]);
  assert.deepEqual(ownerStatementAssignedProperties({ ...owner, name: "Another Owner" }), ["NMB - 400ANEW"]);
  for (const month of [10, 11, 12]) {
    const rows = [reservation("NMB - 400A", 1000, `2026-${month}-23`, 1), reservation("NMB - 400ANEW", 2000, `2026-${month}-24`, 2)];
    rows[0].confirmationCode = "OLD-400A";
    rows[1].confirmationCode = "NEW-400A";
    const report = buildOwnerReport(owner, rows, [], settings, { reportKey: "statement", month, year: 2026, hideZeroReservations: true });
    assert.equal(report.summary.grossPayout, 3000);
    const sections = Array.from(report.html.matchAll(/<section class="property-section">[\s\S]*?<\/section>/g), match => match[0]);
    const oldSection = sections.find(section => section.includes("<h2>NMB - 400A</h2>")) || "";
    const newSection = sections.find(section => section.includes("<h2>NMB - 400ANEW</h2>")) || "";
    assert.match(oldSection, /OLD-400A/);
    assert.doesNotMatch(oldSection, /NEW-400A/);
    assert.match(newSection, /NEW-400A/);
    assert.doesNotMatch(newSection, /OLD-400A/);
    const onlyNew = buildOwnerReport(owner, [rows[1]], [], settings, { reportKey: "statement", month, year: 2026, hideZeroReservations: true });
    assert.equal(onlyNew.summary.grossPayout, 2000);
    assert.doesNotMatch(onlyNew.html, /<h2>NMB - 400A<\/h2>/);
  }
});

describe("Eran's 2027 PMC agreement across reports", () => {
  const eran: OwnerLike = { _id: "eran", name: "ERAN MARON", type: "draft", percent: 0.12, properties: ["NMB - 304B"] };
  const rows = [
    { ...reservation("NMB - 304B", 1000, "2026-12-31", 0), checkOut: "2027-01-03" },
    reservation("NMB - 304B", 1600, "2027-01-01", 1),
    reservation("NMB - 304B", 2600, "2027-12-15", 2),
    reservation("NMB - 304B", 1600, "2028-01-01", 3)
  ];
  it("uses the same dated amounts in admin statements and the owner portal", () => {
    for (const calculationSource of ["reports", "portal"] as const) {
      for (const [year, month, pmc, label] of [[2026, 12, 120, "12%"], [2027, 1, 100, "10%"], [2028, 1, 100, "10%"]] as const) {
        const report = buildOwnerReport(eran, rows, [], settings, { reportKey: "statement", year, month, calculationSource });
        assert.equal(report.summary.pmc, pmc);
        assert.equal(report.summary.draftDue, pmc + (year >= 2027 ? 600 : 0));
        assert.ok(report.html.includes(`Property Management Commission (PMC) ${label}`));
      }
    }
    assert.equal(eran.percent, 0.12);
  });
  it("applies 10% to yearly PMC reports, owner summaries and statement rollups from 2027 onward", () => {
    for (const [year, pmc] of [[2026, 120], [2027, 300], [2028, 100]] as const) {
      const feeds = new Map([["eran", rows]]);
      const income = buildAdminIncomeData([eran], feeds, new Map(), settings, { year });
      assert.equal(income.summary.pmc, pmc);
      assert.equal(income.owners[0].pmc, pmc);
      const summary = buildSummaryReport([eran], feeds, new Map(), settings, { reportKey: "summary", year });
      assert.match(summary.html, new RegExp(`PMC \\(${year < 2027 ? "12" : "10"}\\.00%\\)<\\/span>\\s*<strong>\\$${pmc}\\.00`));
      assert.match(summary.html, year < 2027 ? /PMC \(12\.00%\)/ : /PMC \(10\.00%\)/);
      const annual = buildOwnerReport(eran, rows, [], settings, { reportKey: "statement", year });
      assert.equal(annual.summary.pmc, pmc);
    }
  });
  it("does not apply Eran's agreement to other owners in the PMC report", () => {
    const other: OwnerLike = { ...eran, _id: "other", name: "Other Owner" };
    const income = buildAdminIncomeData([eran, other], new Map([["eran", rows], ["other", [reservation("Other Cottage", 1000, "2027-01-01", 0)]]]), new Map(), settings, { year: 2027, month: 1 });
    assert.equal(income.owners.find(row => row.ownerId === "eran")?.pmc, 100);
    assert.equal(income.owners.find(row => row.ownerId === "other")?.pmc, 120);
    assert.equal(income.summary.pmc, 220);
  });
  it("keeps December's finalized figures and snapshot when later data or base percentages change", () => {
    const original = buildOwnerReport(eran, rows, [], settings, { reportKey: "statement", year: 2026, month: 12 });
    const saved = { year: 2026, month: 12, shareId: "december-final", depositRecorded: true, htmlSnapshot: original.html,
      totals: { netAccommodation: 1000, pmc: 120, ownerPayout: 120, expenses: 0, recurringCharges: 0, grossPayout: 1000, cleaning: 0, websiteVrboFee: 0, taxes: 0 } };
    const before = JSON.stringify(saved);
    const changed = buildOwnerReport({ ...eran, percent: 0.1 }, [reservation("NMB - 304B", 9000, "2026-12-31", 0)], [], settings,
      { reportKey: "statement", year: 2026, month: 12, lockedMonths: [saved] });
    assert.equal(changed.summary.pmc, 120);
    assert.equal(changed.summary.draftDue, 120);
    assert.equal(JSON.stringify(saved), before);
    assert.match(saved.htmlSnapshot, /Property Management Commission \(PMC\) 12%/);
  });
  it("calculates mixed-date ranges row by row and labels both applicable rates", () => {
    const summary = buildSummaryReport([eran], new Map([["eran", rows]]), new Map(), settings,
      { reportKey: "summary", startDate: "2026-12-01", endDate: "2027-01-31" });
    assert.match(summary.html, /PMC \(12\.00% \/ 10\.00%\)<\/span>\s*<strong>\$220\.00/);
    assert.match(summary.html, /PMC \(12\.00% \/ 10\.00%\)/);
  });
});

const novemberStays: Array<[string, number, string]> = [
  ["NMB - 1501", 4450, "2026-11-17"],
  ["NMB - 1704 PERRIN", 1358, "2026-11-11"],
  ["NMB - 1704 PERRIN", 1687, "2026-11-17"],
  ["NMB - 1705 HOLLY", 1008, "2026-11-11"],
  ["NMB - 1705 HOLLY", 1687, "2026-11-17"],
  ["NMB - 1670", 2000, "2026-06-02"]
];

function reservation(property: string, net: number, checkIn: string, index: number): NormalizedReservation {
  return {
    id: `ssk-${index}`,
    property,
    guestName: "Test",
    checkIn,
    checkOut: checkIn,
    nights: 5,
    source: "airbnb",
    platform: "airbnb",
    confirmationCode: `T${index}`,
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

function sskOwner(percent = 0.12): OwnerLike {
  return {
    _id: "ssk",
    name: "SSK G REALTY LLC",
    type: "payout",
    percent,
    properties: [],
    recurringCharges: [
      { label: "Pool Service", amount: 250 },
      { label: "Pest Control", amount: 90 }
    ]
  };
}

describe("income inclusion", () => {
  const rows = novemberStays.map(([property, net, checkIn], index) => reservation(property, net, checkIn, index));
  const withoutNewProperties = buildAdminIncomeData(
    [sskOwner()],
    new Map([["ssk", []]]),
    new Map([["ssk", []]]),
    settings,
    { year: 2026 }
  );
  const withNewProperties = buildAdminIncomeData(
    [sskOwner()],
    new Map([["ssk", rows]]),
    new Map([["ssk", []]]),
    settings,
    { year: 2026 }
  );

  it("includes 1670, 1704, 1705, and 1501 and raises the portfolio totals", () => {
    const names = withNewProperties.properties.map((row) => row.property);
    for (const needle of ["1501", "1670", "1704", "1705"]) {
      assert.ok(names.some((name) => name.includes(needle)), `${needle} missing from ${names.join(", ")}`);
    }
    assert.equal(withoutNewProperties.summary.netAccommodation, 0);
    close(withNewProperties.summary.netAccommodation, 12190);
    close(withNewProperties.summary.pmc, 1462.8);
    assert.equal(withNewProperties.summary.stays, 6);
    assert.ok(withNewProperties.summary.companyIncome > withoutNewProperties.summary.companyIncome);
    assert.equal(withNewProperties.summary.netAccommodation - withoutNewProperties.summary.netAccommodation, 12190);
  });

  it("shows a catalog property that has no stays without changing totals", () => {
    const catalog: PropertyLike[] = [{ name: "NMB - 1670", reportAddress: "1670 Ocean Blvd" }];
    const income = buildAdminIncomeData(
      [sskOwner()],
      new Map([["ssk", rows.filter((row) => row.property !== "NMB - 1670")]]),
      new Map([["ssk", []]]),
      settings,
      { year: 2026 },
      catalog
    );
    const property = income.properties.find((row) => row.property === "NMB - 1670");
    assert.ok(property);
    assert.equal(property?.owner, "Unassigned");
    assert.equal(property?.netAccommodation, 0);
    assert.equal(income.summary.netAccommodation, 10190);
  });

  it("shows one row when two owners have the same listing and counts the first row once, including PMC", () => {
    const stay = reservation("NMB - 304B", 0, "2026-11-08", 1);
    stay.manualTotalPayout = 4172.37;
    stay.manualCleaningFare = 500;
    stay.manualAccommodation = 3059.64;
    stay.totalPayout = 4172.37;
    stay.cleaningFare = 500;
    const eran: OwnerLike = { _id: "eran", name: "ERAN MARON", type: "payout", percent: 0.12, properties: ["NMB - 304B"] };
    const investments: OwnerLike = { _id: "investments", name: "MARON INVESTMENTS LLC", type: "payout", percent: 0.1, properties: [] };
    const reservations = new Map<string, NormalizedReservation[]>([
      ["eran", [stay]],
      ["investments", [{ ...stay, id: "same-stay" }]]
    ]);
    const expenses = new Map([["eran", []], ["investments", []]]);
    const income = buildAdminIncomeData([investments, eran], reservations, expenses, settings, { year: 2026 });
    const again = buildAdminIncomeData([eran, investments], reservations, expenses, settings, { year: 2026 });
    const pmc = 3059.64 * 0.12;
    const rows = income.properties.filter((row) => row.property.includes("304B"));
    assert.equal(rows.length, 1);
    assert.equal(rows[0]?.owner, "ERAN MARON");
    assert.equal(again.properties.find((row) => row.property.includes("304B"))?.owner, "ERAN MARON");
    close(rows[0]?.pmc || 0, pmc);
    close(rows[0]?.grossPayout || 0, 4172.37);
    close(rows[0]?.ownerPayout || 0, 3059.64 - pmc);
    close(income.summary.grossPayout, 4172.37);
    close(income.summary.cleaning, 500);
    close(income.summary.netAccommodation, 3059.64);
    close(income.summary.pmc, pmc);
    close(income.summary.companyIncome, pmc + 500);
    close(income.summary.ownerPayout, 3059.64 - pmc);
    assert.equal(income.summary.stays, 1);
    assert.equal(income.summary.grossPayout === 4172.37 * 2, false);
    const keptOwner = income.owners.find((row) => row.owner === "ERAN MARON");
    const droppedOwner = income.owners.find((row) => row.owner === "MARON INVESTMENTS LLC");
    close(keptOwner?.pmc || 0, pmc);
    close(keptOwner?.grossPayout || 0, 4172.37);
    assert.equal(keptOwner?.properties, 1);
    close(droppedOwner?.pmc || 0, 0);
    close(droppedOwner?.grossPayout || 0, 0);
    close(droppedOwner?.companyIncome || 0, 0);
    assert.equal(droppedOwner?.stays, 0);
    assert.equal(droppedOwner?.properties, 0);
    const november = income.monthly.find((row) => row.month === 11);
    close(november?.grossPayout || 0, 4172.37);
    close(november?.pmc || 0, pmc);
    assert.equal(november?.stays, 1);
  });

  it("uses the same full-year Guesty query for a November statement and the income page", () => {
    const statementQuery = reservationQueryForPeriod("2026-11-01", "2026-11-30");
    assert.deepEqual(statementQuery, ownerReportReservationQuery(2026));
    assert.equal(statementQuery.allProperties, true);
    assert.equal(statementQuery.startDate, "2026-01-01");
    assert.equal(statementQuery.endDate, "2026-12-31");
  });
});

describe("SSK November statement", () => {
  const rows = novemberStays
    .filter(([, , checkIn]) => checkIn.startsWith("2026-11"))
    .map(([property, net, checkIn], index) => reservation(property, net, checkIn, index));

  it("includes the test stays and charges 12% when the stored rate is 0.12 or 12", () => {
    const correct = buildOwnerReport(sskOwner(0.12), rows, [], settings, { reportKey: "statement", month: 11, year: 2026 });
    const mistyped = buildOwnerReport(sskOwner(12), rows, [], settings, { reportKey: "statement", month: 11, year: 2026 });
    close(correct.summary.netAccommodation, 10190);
    close(correct.summary.pmc, 1222.8);
    assert.equal(correct.summary.bookedNights, 25);
    close(mistyped.summary.pmc, 1222.8);
    close(correct.summary.ownerPayout, 10190 - 1222.8 - 340);
    for (const name of ["NMB - 1501", "NMB - 1704 PERRIN", "NMB - 1705 HOLLY"]) {
      assert.ok(correct.html.includes(name));
    }
    assert.equal(mistyped.summary.pmc === 122280, false);
  });

  it("shows recurring charges when the reservation feed is empty", () => {
    const report = buildOwnerReport(sskOwner(), [], [], settings, { reportKey: "statement", month: 11, year: 2026 });
    assert.equal(report.summary.netAccommodation, 0);
    assert.equal(report.summary.pmc, 0);
    assert.equal(report.summary.recurringCharges, 340);
    assert.ok(report.html.includes("Pool Service"));
    assert.ok(report.html.includes("Pest Control"));
  });
});

import { cancelRecording, allowCleaningAfterFinal, historyRow, importedPayments, paymentId, recordReturn, mergedAch, reviewedLines, verifiedSelection, type Batch } from "./ach-records";
import { annualAchHistoryHtml } from "./reports";

describe("Admin ACH confirmations", () => {
  const payout = { ownerId: "one", name: "Sample", account: "", amount: 276884, kind: "payout" as const };
  const draft = { ...payout, ownerId: "two", name: "Second", kind: "draft" as const, amount: 4500 };
  const review = { year: 2026, month: 12, today: "2027-03-02", lines: [payout, draft] };
  const batch: Batch = { year: 2026, month: 12, _id: "2026-12", payments: [payout, draft].map(row => ({
    ...row, processed: "2027-01-05", recordedAt: new Date("2027-01-10"), by: "admin"
  })) };
  it("rejects stale, duplicate, future and malformed selections, and supports a subset", () => {
    assert.deepEqual(verifiedSelection(review, [draft], "2027-01-05"), [draft]);
    for (const date of ["", "2027-02-29", "2027-03-03", "2026-11-30"])
      assert.equal(verifiedSelection(review, [payout], date), null);
    for (const rows of [[], [draft, draft], [{ ...draft, amount: 4501 }], [{ ...draft, kind: "payout" as const }]])
      assert.equal(verifiedSelection(review, rows, "2027-01-05"), null);
    const lines = reviewedLines(review.lines, batch.payments, {}, 2026, 12);
    assert.equal(verifiedSelection({ ...review, lines }, [draft], "2027-01-05"), null);
  });
  it("cancels one manual entry only for its statement month, preserving the original and allowing correction", () => {
    const row = batch.payments[0];
    const input = { id: paymentId(row), period: "2026-12", confirmed: true as const, reason: "Wrong date" };
    const { payments, cancellation } = cancelRecording(batch, input, "reviewer");
    assert.equal(cancellation.original.processed, "2027-01-05");
    assert.equal(cancellation.cancelledBy, "reviewer");
    assert.equal(cancellation.reason, "Wrong date");
    assert.deepEqual(payments, [batch.payments[1]]);
    const after = { ...batch, payments, cancellations: [cancellation] };
    assert.equal(mergedAch("one", [], [after]).length, 0);
    assert.equal(buildOwnerPaymentCheck(2026, {}, mergedAch("two", [], [after])).processedNet, -4500);
    assert.equal(reviewedLines([row], payments, {}, 2026, 12)[0].status, undefined);
    assert.throws(() => cancelRecording(after, input, "reviewer"));
    for (const change of [{period:"2027-01"}, {reason:" "}, {id:"other"}])
      assert.throws(() => cancelRecording(batch, { ...input, ...change }, "reviewer"));
    assert.throws(() => cancelRecording({ ...batch, payments: [{ ...row, bankId: "bank" }] }, { ...input, id: "bank" }, "reviewer"));
    const returned = recordReturn(row, { ...input, returned: "2027-01-08" }, "admin", review.today);
    assert.throws(() => cancelRecording({ ...batch, payments: [returned] }, input, "reviewer"));
  });
  it("requires confirmation, reason and a valid return date and rejects repeated or stale actions", () => {
    const row = batch.payments[0];
    const input = { id: paymentId(row), returned: "2027-01-07", confirmed: true as const, reason: " NSF " };
    for (const override of [{ reason: "  " }, { id: "other" }, { returned: "2027-01-04" }, { returned: "2027-02-30" }, { returned: "2027-04-02" }])
      assert.throws(() => recordReturn(row, { ...input, ...override }, "admin", review.today));
    const returned = recordReturn(row, input, "reviewer", review.today);
    assert.equal(historyRow(returned).reason, "NSF");
    assert.equal(returned.reversal?.returnedBy, "reviewer");
    assert.throws(() => recordReturn(returned, input, "admin", review.today));
    assert.equal(verifiedSelection({ ...review, history: [historyRow(returned)] }, [payout], "2027-01-06"), null);
  });
  it("excludes returned drafts and payouts, keeps original history and counts a replacement once", () => {
    for (const row of batch.payments) {
      const returned = recordReturn(row, { id: paymentId(row), returned: "2027-01-07", confirmed: true, reason: "NSF" }, "admin", review.today);
      const entries = mergedAch(row.ownerId, [], [{ ...batch, payments: [returned] }]);
      const payment = buildOwnerPaymentCheck(2026, { ownerPayout: 45, statementMonth12: 45 }, entries);
      assert.equal(payment.processedNet, 0);
      assert.equal(payment.decemberPending, false);
      assert.match(annualAchHistoryHtml(entries, 2026, {}), /Returned 2027-01-07/);
      assert.doesNotMatch(annualAchHistoryHtml(entries, 2026, {}), /NSF/);
      assert.equal(reviewedLines([row], [returned], {}, 2026, 12)[0].status, undefined);
      const retry = mergedAch(row.ownerId, [], [{ ...batch, payments: [returned, { ...row, processed: "2027-01-10" }] }]);
      assert.equal(buildOwnerPaymentCheck(2026, {}, retry).processedNet, row.kind === "draft" ? -row.amount : row.amount);
    }
  });
  it("allows only the returned split amount to be replaced after month-end", () => {
    const final = batch.payments[1];
    const split = { ...final, account: "Mid-month cleaning", amount: 7500 };
    const returned = recordReturn(split, { id: paymentId(split), returned: "2027-01-07", confirmed: true, reason: "NSF" }, "admin", review.today);
    const rows = [returned, final];
    assert.equal(allowCleaningAfterFinal(rows, final.ownerId, 7500), true);
    assert.equal(allowCleaningAfterFinal(rows, final.ownerId, 7600), false);
    assert.equal(allowCleaningAfterFinal([final], final.ownerId, 7500), false);
    const entries = mergedAch(final.ownerId, [], [{ ...batch, payments: rows }]);
    assert.equal(buildOwnerPaymentCheck(2026, {}, entries).processedNet, -4500);
  });
  it("returns a single identical imported transaction without reviving it on reimport", () => {
    const entry = { amount: 5000, kind: "draft" as const, date: "01/05/2027", timestamp: dateValue("01/05/2027"), pending: false };
    const bank = [entry, entry];
    const rows = importedPayments("one", "Sample", bank, 2026, 12, []);
    const returned = recordReturn(rows[0], { id: paymentId(rows[0]), confirmed: true, returned: "2027-01-07", reason: "NSF" }, "admin", review.today);
    const entries = mergedAch("one", bank, [{ ...batch, payments: [returned] }]);
    assert.equal(buildOwnerPaymentCheck(2026, {}, entries).processedNet, -5000);
    assert.equal(importedPayments("one", "Sample", entries, 2026, 12, [returned])[0].bankId, rows[1].bankId);
  });
  it("uses actual processing dates, isolates owners and counts December only once", () => {
    const entries = mergedAch("one", [], [batch]);
    assert.equal(entries.length, 1);
    assert.equal(entries[0].date, "01/05/2027");
    assert.equal(buildOwnerPaymentCheck(2026, {}, entries).processedNet, 276884);
    assert.equal(buildOwnerPaymentCheck(2027, {}, entries).processedNet, 0);
    assert.equal(buildOwnerPaymentCheck(2026, {}, mergedAch("two", [], [batch])).processedNet, -4500);
    assert.match(annualAchHistoryHtml(entries, 2027, {}), /Prior-year ACH processed in 2027.*01\/05\/2027.*2,768.84/);
    assert.equal(mergedAch("other", [], [batch]).length, 0);
  });
  it("merges pending and imported payments and honors a late processing date", () => {
    const [manual] = mergedAch("one", [], [batch]);
    const imported = { ...manual, statementPeriod: undefined };
    assert.equal(mergedAch("one", [imported], [batch]).length, 1);
    assert.ok(reviewedLines([payout], [], { one: [imported] }, 2026, 12)[0].status);
    const late = { ...batch, _id: "2027-01", year: 2027, month: 1,
      payments: [{ ...batch.payments[0], processed: "2027-03-01" }] };
    const entries = mergedAch("one", [{ ...imported, date: "02/05/2027", timestamp: dateValue("02/05/2027"), pending: true }], [late]);
    assert.equal(entries.length, 1);
    assert.equal(buildOwnerPaymentCheck(2027, {}, entries).months[0].net, 276884);
    assert.equal(buildOwnerPaymentCheck(2027, {}, entries).months[1].net, 0);
  });
});

it("keeps SSK payouts and expense-only drafts in their own bank accounts", () => {
  const owner = { ...sskOwner(0), recurringCharges: [] };
  const stays = [reservation("NMB - 1501", 500, "2026-11-17", 0)];
  const expenses = [{ ownerId: "ssk", property: "NMB - 1705 HOLLY", year: 2026, month: 11, type: "Repair", amount: 90 }];
  const report = buildSummaryReport([owner], new Map([["ssk", stays]]), new Map([["ssk", expenses]]),
    settings, { reportKey: "summary", summaryView: "ach", year: 2026, month: 11 });

  assert.deepEqual(report.instructions?.map(r => [r.ownerId, r.account, r.kind, r.amount]),
    [["ssk", "1704 + 1705 account", "draft", 9000], ["ssk", "1501 account", "payout", 50000]]);
  assert.match(report.html, /From 1704 \+ 1705 account<\/small><\/td>\s*<td>\$90\.00/);
  assert.match(report.html, /To 1501 account<\/small><\/td>\s*<td>\$500\.00/);
});

it("shows February's cumulative revenue without including March stays", () => {
  const owner: OwnerLike = { _id: "owner", name: "Example Owner", type: "payout", percent: 0, projectedRevenue: 75000 };
  const rows = [
    reservation("Cottage", 5000, "2026-01-03", 0),
    reservation("Cottage", 2000, "2026-02-03", 1),
    reservation("Cottage", 4000, "2026-03-03", 2)
  ];
  const report = buildOwnerReport(owner, rows, [], settings, { reportKey: "statement", year: 2026, month: 2, lockedMonths: [] });
  assert.match(report.performanceHtml || "", /max="75000" value="7000"/);
  assert.match(report.performanceHtml || "", /Gross Rental So Far<\/span><strong>\$7,000\.00/);
  assert.doesNotMatch(report.performanceHtml || "", /Owner Net|Net Accommodation/);
  assert.equal(report.summary.ownerPayout, 2000);
});

it("shows separate property targets above the December statement totals", () => {
  const owner: OwnerLike = {
    _id: "owner", name: "Three cottages", type: "payout", percent: 0,
    properties: ["NMB - 3104-1", "NMB - 3104-2", "NMB - 3104-3"],
    propertyRevenueProjections: [{ property: "NMB - 3104-1", amount: 4000 }, { property: "NMB - 3104-2", amount: 3000 }]
  };
  const rows = [
    reservation("NMB - 3104-1", 5000, "2026-11-03", 0),
    reservation("NMB - 3104-2", 2000, "2026-12-03", 1)
  ];
  const report = buildOwnerReport(owner, rows, [], settings, { reportKey: "statement", year: 2026, month: 12, lockedMonths: [] });
  const propertyRows = report.performanceHtml?.split("</tbody>")[0];
  assert.equal(propertyRows?.match(/<th scope="row">/g)?.length, 3);
  assert.match(report.html, /3104-1<\/th>[\s\S]*?gross-progress-overage[\s\S]*?gross-progress-label">4k<\/small>[\s\S]*?gross-progress-overage-label[^>]*>\+1k<\/small>/);
  assert.match(report.html, /3104-2<\/th>[\s\S]*?\$1,000\.00 below target[\s\S]*?gross-progress-label">3k<\/small>/);
  const portal = buildOwnerReport(owner, rows, [], settings, {
    reportKey: "statement", year: 2026, month: 12, lockedMonths: [], showAccommodationProgress: true
  });
  assert.match(portal.yearToDateHtml || "", /Owner Payout<\/span><strong>\$7,000\.00/);
  assert.doesNotMatch(portal.html, /Year-to-Date Summary/);
  assert.match(portal.performanceHtml || "", /property-target-status reached">\+\$1,000\.00<\/small>/);
  assert.match(portal.performanceHtml || "", /property-target-status">-\$1,000\.00<\/small>/);
  assert.match(report.performanceHtml || "", /<tfoot><tr><th scope="row">Total<\/th><td>\$7,000\.00<\/td>\s*<td><strong>\$7,000\.00/);
  assert.match(report.html, /<\/header>\s*<section id="property-performance"[\s\S]*<h2 class="statement-month-summary">December Summary<\/h2>\s*<dl class="payout-statement-lines payout-monthly-lines">/);
  assert.equal(report.summary.ownerPayout, 2000);
});

it("excludes Eran's archived listings and keeps property addresses out of a multi-property header", () => {
  const owner: OwnerLike = { name: "ERAN MARON", type: "payout", percent: 0, properties: ["MB - Tuscan C", "NMB - 304B"] };
  const stays = [reservation("MB-TUS-CR", 1000, "2026-12-03", 0), reservation("GC - 1211A", 800, "2026-12-03", 1)];
  const properties = [{ name: "MB - Tuscan C", reportAddress: "1 Active Street" }, { name: "NMB - 304B", reportAddress: "2 Active Street" }];
  const report = buildOwnerReport(owner, stays, [], settings, { reportKey: "statement", year: 2026, month: 12, lockedMonths: [] }, properties);
  assert.doesNotMatch(report.html, /1211A/);
  assert.doesNotMatch(report.html.split("</header>")[0], /Active Street/);
  assert.match(report.performanceHtml || "", /Tuscan C<\/th>[\s\S]*?\$1,000\.00/);
  assert.equal(report.summary.pmc, 120);
  assert.equal(report.summary.ownerPayout, 880);
});

it("limits archived annual statements to their managed months and keeps October ACH for September", () => {
  for (const [name, firstMonth] of [["113-15 - JESSE", 7], ["7401 - ZVIKA ELYA", 4]] as const) {
    const owner: OwnerLike = {
      _id: "owner", name, type: "payout", percent: 0,
      recurringCharges: [{ label: "Pest control", amount: 50 }]
    };
    const rows = [
      reservation("Cottage", 700, "2026-01-03", 0),
      reservation("Cottage", 1000, "2026-09-03", 1),
      reservation("Cottage", 4000, "2026-10-03", 2)
    ];
    const expenses = [{ ownerId: "owner", property: "Cottage", year: 2026, month: 10, type: "Repair", amount: 99 }];
    const report = buildOwnerReport(owner, rows, expenses, settings, { reportKey: "1099", current1099: true, year: 2026 });
    const expected = 1000 - 50 * (10 - firstMonth);
    assert.equal(report.summary.firstStatementMonth, firstMonth);
    assert.equal(report.summary.lastStatementMonth, 9);
    assert.equal(report.summary.ownerPayout, expected);
    assert.equal(report.summary.statementMonth10, 0);
    assert.match(report.html, /Period: 01\/01\/2026 - 12\/31\/2026/);
    const outside = buildOwnerReport(owner, rows, expenses, settings, { reportKey: "statement", year: 2026, month: 10 });
    assert.equal(outside.summary.ownerPayout, 0);
    assert.equal(outside.summary.recurringCharges, 0);
    assert.doesNotMatch(outside.html, /Repair/);
    const managedMonth = buildOwnerReport(owner, rows, expenses, settings, { reportKey: "statement", year: 2026, month: 9 });
    assert.equal(managedMonth.summary.ownerPayout, report.summary.statementMonth9);
    const transactions = ["10/05/2026", "11/05/2026"].map((date) => ({
      date, timestamp: dateValue(date), kind: "payout" as const, amount: expected * 100, pending: false
    }));
    assert.equal(buildOwnerPaymentCheck(2026, report.summary, transactions).difference, 0);
  }
});

it("keeps the two 113-15 owners separate and counts only their management months in PMC", () => {
  const property = "GCSSB - 113B-15S";
  const owners: OwnerLike[] = [
    { _id: "jesse", name: "113-15 - JESSE", w9LegalName: "Jesse E. Holt", archived: true, type: "payout", percent: 0.12, properties: [property] },
    { _id: "matthew", name: "113-15 - MATTHEW", w9LegalName: "Matthew Biddington", archived: true, type: "payout", percent: 0.12, properties: [property] }
  ];
  const rows = [reservation(property, 1000, "2026-06-10", 0), reservation(property, 2000, "2026-07-10", 1)];
  const sharedFeed = new Map(owners.map((owner) => [String(owner._id), rows]));
  const annual = buildAdminIncomeData(owners, sharedFeed, new Map(), settings, { year: 2026 });
  assert.deepEqual(annual.properties.map((row) => [row.ownerId, row.pmc]), [["matthew", 120], ["jesse", 240]]);
  assert.match(annual.properties[0].ownerLabel || "", /113-15 - Matthew Biddington · Former owner/);
  assert.equal(annual.summary.pmc, 360);
  const july = buildAdminIncomeData(owners, sharedFeed, new Map(), settings, { year: 2026, month: 7 });
  assert.deepEqual(july.properties.map((row) => row.ownerId), ["jesse"]);
  const followingYear = buildAdminIncomeData(owners, sharedFeed, new Map(), settings, { year: 2027 });
  assert.ok(followingYear.owners.every((row) => row.ownerId !== "matthew"));
});

it("keeps annual receipt rows and a performance box when an owner has no Vrbo or ACH activity", () => {
  const owner: OwnerLike = { name: "Owner fixture", type: "payout", percent: 0.12 };
  const request = { reportKey: "1099" as const, year: 2026, current1099: true };
  const screen = buildOwnerReport(owner, [], [], settings, request);
  const printed = buildOwnerReport(owner, [], [], settings, { ...request, annualRecipientCopy: true });
  const receipt = (html: string) => html.match(/aria-label="Annual payout receipt"[\s\S]*?<\/section>/)?.[0] || "";
  const screenReceipt = receipt(screen.html);
  assert.equal(screenReceipt, receipt(printed.html));
  for (const label of ["Gross Rentals", "Total Gross payout", "Other channel commission",
    "Net accommodation", "Owner net", "ACH processed"]) {
    assert.ok(screenReceipt.includes(label), label);
  }
  assert.ok(screenReceipt.includes("<dt>ACH processed</dt><dd>—</dd>"));
  assert.doesNotMatch(screenReceipt, /Direct Vrbo|Vrbo direct deposit/i);
  assert.ok(screen.html.includes("Actual Gross Revenue"));
});

it("normalizes an archived statement heading for web and print while keeping its saved amounts", () => {
  const original = '<article class="report-sheet"><h1>Archived Owner Statement</h1><p>July 2026</p><p>Net to owner: $200.00</p></article>';
  const html = layoutSavedMonthlyReport(original, "July 2026");
  assert.ok(html.includes('<h1>Statement</h1>'));
  assert.ok(html.includes('<strong>Archived Owner</strong>'));
  assert.ok(html.includes('July Summary'));
  assert.ok(html.includes('Net to owner: $200.00'));
  assert.equal(layoutSavedMonthlyReport(html, "July 2026").replace(/\s+/g, " "), html.replace(/\s+/g, " "));
});

it("records Eran's mid-month ACH against the same statement and keeps the final draft separate", () => {
  const owner = { _id: "eran", name: "ERAN MARON", type: "draft" as const, percent: 0, properties: ["NMB - 304B"],
    cleaningPaymentConfirmations: { "2027-02": { amountCents: 45000, processed: "2027-02-15", confirmedAt: "2027-02-18" } } };
  const rows = [
    { ...reservation("NMB - 304B", 1500, "2027-02-10", 0), manualCleaningFare: 500 },
    { ...reservation("NMB - 304B", 1400, "2027-02-16", 1), manualCleaningFare: 400 }
  ];
  const split = { ownerId: "eran", name: owner.name, account: cleaningAccount, kind: "draft" as const,
    amount: 45000, processed: "2027-02-15", recordedAt: new Date("2027-02-18"), by: "admin" };
  const batch: Batch = { year: 2027, month: 2, _id: "2027-02", payments: [split] };
  const statement = buildOwnerReport(owner, rows, [], settings, { reportKey: "statement", year: 2027, month: 2 });
  assert.equal(statement.cleaningSplit?.processed, "2027-02-15");
  const payment = { date: "", timestamp: 0, statementPeriod: "2027-02", amount: 65000, kind: "draft" as const, pending: false };
  assert.equal(checkStatementCopy(monthlyOwnerCopy(statement.html, owner), statement.summary, true,
    [payment, { ...payment, amount: 45000, cleaningSplit: true }], 2027, 2), undefined);
  assert.equal(statement.summary.cleaning, 900);
  assert.equal(statement.summary.pmc, 200);
  const summary = buildSummaryReport([owner], new Map([["eran", rows]]), new Map(), settings,
    { reportKey: "summary", summaryView: "ach", year: 2027, month: 2 });
  const lines = reviewedLines(summary.instructions!, batch.payments, {}, 2027, 2);
  assert.equal(lines.length, 1);
  assert.equal(lines[0].status, undefined);
  assert.equal(lines[0].amount, Math.round(Number(statement.summary.draftDue) * 100));
  assert.equal(lines[0].kind, "draft");
  assert.equal(lines[0].amount, 65000);
  batch.payments.push({ ...split, ...lines[0], processed: "2027-03-05" });
  const entries = mergedAch("eran", [], [batch]);
  assert.equal(entries.length, 2);
  assert.equal(mergedAch("eran", entries.map(e => ({ ...e, statementPeriod: undefined })), [batch]).length, 2);
  const check = buildOwnerPaymentCheck(2027, {}, entries);
  assert.equal(check.months[0].net, 0);
  assert.equal(check.months[1].net, -110000);
  assert.equal(check.processedNet, -110000);
  const overview = buildOwnerReport(owner, rows, [], settings, { reportKey: "statement", year: 2027,
    statementYearOverview: "owner", showAccommodationProgress: true, ownerDetailedStatement: true, lockedMonths: [], annualAchEntries: entries });
  assert.match(overview.yearToDateHtml || "", /02\/15\/2027<\/td><td>Mid-month cleaning draft/);
  assert.match(overview.yearToDateHtml || "", /03\/05\/2027<\/td><td>Draft/);
  assert.match(overview.yearToDateHtml || "", /ACH processed<\/dt><dd>-\$1,100\.00/);
});

it("splits Eran's cleaning from January 2027 and reduces the draft only by confirmed payments", () => {
  const owner: OwnerLike = { _id: "eran", name: "ERAN MARON", type: "draft", percent: 0, properties: ["NMB - 304B", "NMB - 400A", "NMB - 400B"] };
  const rows = [
    { ...reservation("NMB - 304B", 1000, "2027-02-15", 0), manualCleaningFare: 500 },
    { ...reservation("NMB - 304B", 1000, "2027-02-16", 1), manualCleaningFare: 400 }
  ];
  const month = { reportKey: "statement" as const, year: 2027, month: 2 };
  const pending = buildOwnerReport(owner, rows, [], settings, month);
  assert.deepEqual(pending.cleaningSplit, {
    year: 2027, month: 2, midMonthDueDate: "2027-02-15", finalDueDate: "2027-03-05",
    firstPaymentCents: 50000, monthTotalCents: 90000, confirmedCents: null
  });
  assert.match(pending.html, /Pending confirmation/);
  assert.match(pending.html, /Remaining cleaning balance in next draft[\s\S]*?<strong>\$900\.00<\/strong>/);
  assert.match(pending.html, /400A<\/h2>[\s\S]*?No reservations found\.[\s\S]*?Property Expenses/);
  assert.match(pending.html, /400B<\/h2>[\s\S]*?No reservations found\.[\s\S]*?Property Expenses/);
  const confirmed = buildOwnerReport({ ...owner, cleaningPaymentConfirmations: {
    "2027-02": { amountCents: 45000, confirmedAt: "2027-02-15" }
  } }, rows, [], settings, month);
  assert.equal(confirmed.cleaningSplit?.confirmedCents, 45000);
  assert.equal(Number(confirmed.summary.draftDue), Number(pending.summary.draftDue) - 450);
  assert.equal(confirmed.summary.cleaning, pending.summary.cleaning);
  assert.match(confirmed.html, /Remaining cleaning balance[\s\S]*?<strong>\$450\.00<\/strong>/);
  assert.equal(buildOwnerReport(owner, [], [], settings, { ...month, year: 2026 }).cleaningSplit, undefined);
  assert.equal(buildOwnerReport({ ...owner, name: "Another Owner" }, [], [], settings, month).cleaningSplit, undefined);
  assert.equal(eranCleaningReminderPeriod("2026-12-10"), "");
  assert.equal(eranCleaningReminderPeriod("2027-02-09"), "");
  assert.equal(eranCleaningReminderPeriod("2027-02-10"), "2027-02");
});


it("keeps the property expenses table without an inline add button", () => {
  const owner: OwnerLike = { _id: "owner", name: "Payout Owner", type: "payout", percent: 0, properties: ["NMB - 1501"] };
  const request = { reportKey: "statement" as const, year: 2027, month: 2 };
  const admin = buildOwnerReport(owner, [], [], settings, request);
  const portal = buildOwnerReport(owner, [], [], settings, { ...request, readOnly: true });
  assert.doesNotMatch(admin.html, /data-report-action="add-expense"/);
  assert.doesNotMatch(stripReportEditControls(admin.html), /Add Property Expense/);
  assert.match(portal.html, /No reservations found/);
  assert.match(portal.html, /Property Expenses/);
  assert.doesNotMatch(portal.html, /Add Property Expense/);
});

it("reconciles the annual receipt to processed ACH without showing payment exceptions", () => {
  const date = "02/05/2026";
  const summary = { ownerPayout: 16040.18, statementMonth12: -45, directVrboDeposit: 0 };
  const payment = { date, timestamp: dateValue(date), kind: "payout" as const, amount: 1508519, pending: false };
  const receipt = annualPaymentReceiptHtml(2026, summary, [payment], "Yen C. French");
  assert.doesNotMatch(receipt, /ACH reconciliation adjustment|Vrbo direct deposit/);
  assert.match(receipt, /ACH processed<\/dt><dd>\$15,085\.19/);
  assert.match(receipt, /Calculated full-year ACH balance<\/dt><dd>\$954\.99/);
  assert.doesNotMatch(receipt, /Amount due|Overpaid|Underpaid|OVP|UDP/i);
  const over = annualPaymentReceiptHtml(2026, summary, [{ ...payment, amount: 1618518 }], "Yen C. French");
  assert.match(over, /Calculated full-year ACH balance<\/dt><dd>-\$145\.00/);
  assert.doesNotMatch(over, /Recorded pending ACH/);
  assert.doesNotMatch(over, /Amount due|Overpaid|Underpaid|OVP|UDP/i);
});

it("groups the annual booking deductions without changing recorded amounts or exposing the admin comparison", () => {
  const owner: OwnerLike = { name: "YZ fixture", type: "payout", percent: 0.12, properties: ["NMB - 1501"] };
  const rows = [{ ...reservation("NMB - 1501", 700, "2026-07-01", 0), totalPayout: 1000, cleaningFare: 100, rowTaxTotal: 20 }];
  const request = { reportKey: "1099" as const, current1099: true, year: 2026 };
  const screen = buildOwnerReport(owner, rows, [], settings, request);
  const pdf = buildOwnerReport(owner, rows, [], settings, { ...request, annualRecipientCopy: true });
  assert.equal(pdf.summary.grossPayout, 1000);
  assert.equal(pdf.summary.pmc, 84);
  assert.equal(pdf.summary.ownerPayout, 616);
  assert.deepEqual(screen.summary, pdf.summary);
  assert.match(pdf.html, /Guest cleaning fees<\/dt><dd>-\$100\.00/);
  assert.match(pdf.html, /Booking fees, taxes, linens, channel commission, credit card processing fees, insurance<\/dt><dd>-\$200\.00/);
  assert.doesNotMatch(pdf.html, /annual-fee-review|Was -\$20\.00/);
  assert.match(screen.html, /insurance<\/dt><dd>-\$200\.00/);
  assert.match(screen.html, /Original fees \$20\.00 · PAF added \$180\.00 · Displayed fees \$200\.00/);
  assert.match(screen.html, /<strong>PAF<\/strong> \$180\.00/);
  assert.doesNotMatch(ownerAnnualReportHtml(screen.html, true, true) || "", /annual-admin-paf|\$180\.00/);
  assert.doesNotMatch(ownerAnnualReportHtml(screen.html, true, true) || "", /insurance<\/dt><dd>-\$200\.00/);
  assert.doesNotMatch(pdf.html, /annual-admin-paf/);
  const gho = buildOwnerReport({ ...owner, name: "GHO REVOCABLE TRUST" }, rows, [], settings, request);
  assert.match(gho.html, /insurance<\/dt><dd>-\$200\.00/);
  assert.match(gho.html, /<strong>PAF<\/strong> \$180\.00/);
  assert.equal(gho.internalPaf, 180);
  assert.doesNotMatch(ownerAnnualReportHtml(gho.html, false, false) || "", /Booking fees, taxes, linens|annual-admin-paf/);
  assert.doesNotMatch(ownerAnnualReportHtml(gho.html, true, true) || "", /annual-admin-paf/);
  const eran = buildOwnerReport({ ...owner, name: "Eran Maron" }, rows, [], settings, request);
  assert.doesNotMatch(eran.html, /Booking fees, taxes, linens|annual-admin-paf/);
});

it("keeps the prior owner credit separate from the full December payout", () => {
  const date = "12/05/2026";
  const receipt = annualPaymentReceiptHtml(2026, { ownerPayout: 66568.20, statementMonth12: 2768.84 },
    [{ date, timestamp: dateValue(date), kind: "payout", amount: 6408731, pending: false }], "Nicole Brokaw Wood", true);
  assert.match(receipt, /Prior-period owner credit<\/dt><dd>\$287\.95/);
  assert.match(receipt, /Planned ACH payout[^<]*<\/dt><dd>\$2,768\.84/);
  assert.match(receipt, /Remaining balance after planned Jan 5 ACH<\/dt><dd>\$0\.00/);
  assert.doesNotMatch(receipt, /already paid|payout remaining|2,480\.89/i);
});

it("includes Carl's direct Vrbo payment in 2026 property performance without changing the statement totals", () => {
  const owner: OwnerLike = { _id: "carl", name: "113-13 - CARL", properties: ["Cottage"], type: "payout", percent: 0.12, projectedRevenue: 75000 };
  const rows = [reservation("Cottage", 80439.21, "2026-08-04", 1)];
  const expenses = [{ ownerId: "carl", property: "Cottage", year: 2026, month: 8, type: "Management fee",
    notes: "PMC on $2,527.87 paid to the owner from Vrbo", amount: 255.34 },
    { ownerId: "carl", property: "Cottage", year: 2026, month: 8, type: "Cleaning",
      notes: "Paid to the owner on Vrbo", amount: 400 }];
  const request = { reportKey: "statement" as const, year: 2026, month: 12, lockedMonths: [], showAccommodationProgress: true };
  const baseline = buildOwnerReport(owner, rows, [{ ...expenses[0], notes: "" }, expenses[1]], settings, request);
  const report = buildOwnerReport(owner, rows, expenses, settings, request);
  const portal = buildOwnerReport(owner, rows, expenses, settings, { ...request, readOnly: true });
  assert.match(report.performanceHtml || "", /Gross Rental So Far<\/span><strong>\$82,967\.08/);
  assert.match(report.performanceHtml || "", /Includes \$2,527\.87 Vrbo paid to owner/);
  assert.match(report.performanceHtml || "", /\+\$7,967\.08/);
  assert.match(report.performanceHtml || "", /Year to date \$80,439\.21/);
  assert.match(report.performanceHtml || "", /\+\$2,127\.87 Vrbo paid to owner after cleaning/);
  assert.match(report.performanceHtml || "", /Year to date with direct Vrbo \$82,567\.08/);
  assert.equal(portal.performanceHtml, report.performanceHtml);
  assert.deepEqual(report.summary, baseline.summary);
  const overview = { ...request, statementYearOverview: "admin" as const };
  const annualLines = buildOwnerReport(owner, rows, expenses, settings, overview).yearToDateHtml || "";
  assert.match(annualLines, /Vrbo Direct Deposit Paid To Owner<\/dt><dd>\$2,527\.87/);
  assert.match(annualLines, /Net Accommodation \(Ocean Vacations\) <small class="net-accommodation-exclusions"/);
  assert.equal(annualLines.match(/net-accommodation-exclusions/g)?.length, 1);
  assert.match(annualLines, /Vrbo Cleaning<\/dt><dd>-\$400\.00[\s\S]*Net Accommodation \(Vrbo\)<\/dt><dd>\$2,127\.87/);
  assert.match(annualLines, /Net Accommodation \(Incl\. Vrbo\)<\/dt><dd>\$82,567\.08/);
  assert.match(annualLines, /Property Management Commission \(PMC\) 12%<\/dt><dd>-\$9,652\.71/);
  assert.match(annualLines, /Vrbo Property Management Commission \(PMC\) 12%<\/dt><dd>-\$255\.34/);
  const managementNet = Number(buildOwnerReport(owner, rows, expenses, settings, { ...request, month: 8 }).summary.ownerPayout);
  const money = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
  assert.ok(annualLines.includes(`<dt>Net To Owner From Ocean Vacations</dt><dd>${money.format(managementNet)}</dd>`));
  assert.match(annualLines, /Net To Owner From Ocean Vacations<\/dt><dd>[^<]+<\/dd><\/div><div><dt>Vrbo Direct Deposit Paid To Owner<\/dt><dd>\$2,527\.87/);
  assert.ok(annualLines.includes(`<dt>Total Net To Owner (incl. VRBO)</dt><dd>${money.format(managementNet + 2527.87)}</dd>`));
  const annualReport = buildOwnerReport(owner, rows, expenses, settings, {
    reportKey: "1099", year: 2026, current1099: true, annualAchEntries: []
  });
  assert.equal(annualReport.summary.ownerPayout, Math.round(managementNet * 100) / 100);
  assert.match(annualReport.html, /<dt>Vrbo Direct Deposit Paid To Owner<\/dt><dd>\$2,527\.87<\/dd><\/div>\s*<div[^>]*><dt>Total Net To Owner[\s\S]*?Net To Owner From Ocean Vacations/);
  assert.doesNotMatch(annualReport.html, /Net To Owner From VRBO \(After Cleaning\)/);
  assert.match(annualLines, /Management Reimbursements<\/dt><dd>\$0\.00/);
  assert.match(annualReport.html, /Management Reimbursements<\/dt><dd>\$0\.00/);
  assert.doesNotMatch(annualReport.html, /included in reimbursements/);
  assert.match(annualReport.html, /Vrbo Cleaning<\/dt><dd>-\$400\.00[\s\S]*Net Accommodation \(Vrbo\)<\/dt><dd>\$2,127\.87[\s\S]*Vrbo Property Management Commission \(PMC\) 12%<\/dt><dd>-\$255\.34/);
  assert.ok(annualReport.html.includes(`<dt>Total Net To Owner (incl. VRBO)</dt><dd>${money.format(managementNet + 2527.87)}</dd>`));
  assert.match(annualReport.html, /<details class="property-section annual-reservations" open>/);
  assert.doesNotMatch(buildOwnerReport(owner, rows, expenses, settings, { ...overview, year: 2027 }).yearToDateHtml || "", /Net Accommodation \(Vrbo\)/);
  for (const unadjusted of [
    buildOwnerReport(owner, rows, expenses, settings, { ...request, month: 7 }),
    buildOwnerReport(owner, rows, expenses, settings, { ...request, year: 2027 }),
    buildOwnerReport({ ...owner, name: "Another owner" }, rows, expenses, settings, request)
  ]) assert.doesNotMatch(unadjusted.performanceHtml || "", /Vrbo paid to owner/);
});

it("uses the guest cleaning charge and property cost for PMC cleaning gain", () => {
  const owner: OwnerLike = { _id: "cleaning", name: "Example", type: "payout", percent: 0.12, properties: ["A", "B"] };
  const rows = [
    { ...reservation("A", 1000, "2026-07-01", 0), cleaningFare: 500 },
    { ...reservation("B", 1000, "2026-07-02", 1), cleaningFare: 300 }
  ];
  const data = buildAdminIncomeData([owner], new Map([["cleaning", rows]]), new Map(), settings, { year: 2026 },
    [{ name: "A", cleaningCost: 400 }, { name: "B" }]);
  assert.equal(data.summary.cleaningGain, 100);
  assert.equal(data.summary.cleaningCostMissing, 1);
  assert.equal(data.monthly[6].cleaningGain, 100);
});

it("shows PAF for 2027 and later without changing owner receipt structure or leaking admin PAF", () => {
  const owner: OwnerLike = { name: "827 - Example", type: "payout", percent: 0.12, properties: ["GC - 827B"] };
  for (const year of [2027, 2028]) {
    const rows = [{ ...reservation("GC - 827B", 700, `${year}-07-01`, 0), totalPayout: 1000, cleaningFare: 100, rowTaxTotal: 20 }];
    const report = buildOwnerReport(owner, rows, [], settings, { reportKey: "1099", current1099: true, year });
    assert.equal(report.internalPaf, 180);
    assert.match(report.html, /Accommodation taxes/);
    assert.doesNotMatch(report.html, /Booking fees, taxes, linens|annual-admin-paf/);
    assert.doesNotMatch(ownerAnnualReportHtml(report.html, true, true) || "", /annual-admin-paf/);
  }
});

it("keeps Eran's historic cleaning cost and uses dated future costs without changing guest charges", () => {
  const owner: OwnerLike = { _id: "eran", name: "ERAN MARON", type: "draft", percent: 0.12, properties: ["NMB - 304B"] };
  const rows = [2026, 2027, 2028].map((year, index) => ({ ...reservation("NMB - 304B", 1000, `${year}-07-01`, index), cleaningFare: 500 }));
  const properties: PropertyLike[] = [{ name: "NMB - 304B", cleaningCost: 400,
    cleaningCostHistory: [{ effectiveFrom: "2028-01-01", amount: 450 }] }];
  for (const [year, charged, cost, previous, gain] of [[2026, 500, 325, 325, 175], [2027, 600, 400, 325, 200], [2028, 600, 450, 400, 150]]) {
    const income = buildAdminIncomeData([owner], new Map([["eran", rows]]), new Map(), settings, { year }, properties);
    assert.equal(income.properties[0].cleaningCost, cost);
    assert.equal(income.properties[0].previousCleaningCost, previous);
    assert.equal(income.summary.cleaning, charged);
    assert.equal(income.summary.cleaningGain, gain);
    const admin = buildOwnerReport(owner, rows, [], settings, { reportKey: "statement", year, month: 7 });
    const portal = buildOwnerReport(owner, rows, [], settings, { reportKey: "statement", year, month: 7, calculationSource: "portal", readOnly: true });
    assert.equal(admin.summary.cleaning, charged);
    assert.deepEqual(admin.summary, portal.summary);
    assert.doesNotMatch(monthlyOwnerCopy(portal.html, owner), /PREV CF|cleaning cost per stay|Cleaning gain/i);
  }
});

it("applies Yen's agreed 2026 terms without changing the December expense", () => {
  const owner: OwnerLike = { _id: "yen", name: "1552 - YEN", w9LegalName: "Yen C. French",
    properties: ["Cottage"], type: "payout", percent: 0.15 };
  const rows = [{ ...reservation("Cottage", 19964.92, "2026-08-04", 1), totalPayout: 26310.20,
    cleaningFare: 5796, manualPmc: 2994.73 }];
  const expenses = [
    { ownerId: "yen", property: "Cottage", year: 2026, month: 8, type: "Service", amount: 885 },
    { ownerId: "yen", property: "Cottage", year: 2026, month: 12, type: "Service", amount: 45 }
  ];
  const request = { reportKey: "1099" as const, year: 2026, current1099: true, annualRecipientCopy: true,
    annualAchEntries: [{ date: "09/04/2026", kind: "payout" as const, amount: 1508519, pending: false }] };
  const report = buildOwnerReport(owner, rows, expenses, settings, request);
  assert.equal(report.summary.grossPayout, 26310.20);
  assert.equal(report.summary.pmc, 2994.73);
  assert.equal(report.summary.ownerPayout, 15085.19);
  assert.equal(report.summary.statementMonth12, -45);
  assert.match(report.html, /insurance<\/dt><dd>-\$1,549\.58/);
  assert.match(report.html, /Net accommodation<\/strong> <small [^>]+>\(Excludes cleaning,[^<]+<\/small><\/dt><dd><strong>\$18,964\.62/);
  assert.match(report.html, /Agreed Payout Adjustment<\/dt><dd>\$45\.30/);
  assert.match(report.html, /Calculated full-year ACH balance<\/dt><dd>\$0\.00/);
  const december = buildOwnerReport(owner, rows, expenses, settings, { reportKey: "statement", year: 2026, month: 12 });
  assert.equal(december.summary.ownerPayout, -45);
  const statement = buildOwnerReport(owner, rows, expenses, settings, {
    reportKey: "statement", year: 2026, month: 12, lockedMonths: [], showAccommodationProgress: true,
    statementYearOverview: "admin"
  });
  assert.match(statement.yearToDateHtml || "", /\$18,964\.62[\s\S]*\$15,085\.19/);
  assert.doesNotMatch(report.html, /Pending December excluded/);
  const changed = buildOwnerReport(owner, rows, [{ ...expenses[0], amount: 886 }, expenses[1]], settings, request);
  assert.equal(Math.round(Number(changed.summary.ownerPayout) * 100), 1603919);
});

it("keeps the approved annual statement figures while independently controlling owner visibility", () => {
  const owner: OwnerLike = { _id: "visibility", name: "Example Owner", properties: ["Cottage"], type: "payout", percent: 0.12 };
  const rows = [{ ...reservation("Cottage", 700, "2026-08-04", 1), totalPayout: 1000, cleaningFare: 100, rowTaxTotal: 20 }];
  const expenses = [{ ownerId: "visibility", property: "Cottage", year: 2026, month: 8, type: "Repairs", amount: 30 }];
  const report = buildOwnerReport(owner, rows, expenses, settings, {
    year: 2026, reportKey: "1099", current1099: true, annualRecipientCopy: true,
    annualAchEntries: [{ date: "09/05/2026", kind: "payout", amount: 58600, pending: false }]
  });
  assert.match(report.html, /Cottage Reservations/);
  const before = { ...report.summary };
  for (const detailed of [false, true]) {
    for (const progress of [false, true]) {
      const copy = ownerAnnualReportHtml(report.html, detailed, progress);
      assert.ok(copy);
      assert.doesNotMatch(copy, /Cottage Reservations|Guest Name/);
      assert.equal(copy.includes("Gross Payout"), false);
      assert.equal(copy.includes("Guest cleaning fees"), false);
      assert.equal(copy.includes("Property Performance"), false);
      assert.match(copy, /Net accommodation[\s\S]*PMC[\s\S]*Owner net[\s\S]*ACH processed/);
      assert.doesNotMatch(copy, /Statement amount|Full-year statement total/);
      assert.match(copy, /Net ACH received/);
      assert.match(copy, /Repairs[\s\S]*Owner stays/);
      assert.doesNotMatch(copy, /Booked nights/i);
      assert.doesNotMatch(copy, /annual-fee-review/);
    }
  }
  assert.deepEqual(report.summary, before);
  assert.equal(ownerAnnualReportHtml("<p>Legacy document</p>", false, false), null);
});

it("keeps gross figures out of owner statements except in the enabled progress section", () => {
  const html = '<section id="property-performance" class="property-performance"><h2>Property Performance</h2>$400</section>'
    + '<div class="metric"><span>Gross Payout</span><strong>$300</strong></div>'
    + '<table><tr><th>Stay</th><th>Gross Payout</th><th>Net Acc.</th></tr><tr><td>Example</td><td>$200</td><td>$100</td></tr></table>';
  for (const progress of [false, true]) {
    const visible = ownerStatementHtml(html, progress);
    assert.equal(visible.includes("Property Performance"), progress);
    assert.doesNotMatch(visible, /Gross Payout|\$300|\$200/);
    assert.match(visible, /Net Acc\.[\s\S]*\$100/);
  }
});

it("starts owners net-only and keeps Eran’s gross access locked on", () => {
  for (const name of ["Carl H. Richards", "GHO Revocable Trust", "Another owner"]) {
    const oldGrant = { name, allowGrossView: true, allowDetailedStatement: true, allowStatementGrossSummary: true };
    assert.deepEqual(ownerReportVisibility(oldGrant), {
      detailedStatement: false, detailedAnnual: false, propertyProgress: false
    });
    assert.equal(ownerGrossSummaryVisible(oldGrant), false);
    const enabled = { ...oldGrant, grossViewEnabled: true };
    assert.deepEqual(ownerReportVisibility(enabled), {
      detailedStatement: false, detailedAnnual: false, propertyProgress: false
    });
    assert.equal(ownerGrossSummaryVisible(enabled), false);
    assert.equal(ownerGrossSummaryVisible({ ...enabled, grossViewEnabled: false }), false);
  }
  assert.deepEqual(ownerReportVisibility({ name: "Eran Maron", grossViewEnabled: false }), {
    detailedStatement: true, detailedAnnual: false, propertyProgress: true
  });
  const full = '<section id="property-performance" class="property-performance">$1,000</section><div class="metric"><span>Gross payout</span><strong>$500</strong></div>';
  assert.doesNotMatch(ownerStatementHtml(full, false, true), /Gross payout/);
  assert.doesNotMatch(ownerStatementHtml(full, false, true), /property-performance/);
});

it("keeps Eran and GHO gross progress fixed across statement months without changing monthly net", () => {
  const rows = [
    reservation("Cottage A", 1000, "2026-01-10", 0),
    reservation("Cottage A", 4000, "2026-11-10", 1),
    reservation("Cottage B", 3000, "2026-07-10", 2)
  ];
  for (const name of ["ERAN MARON", "GHO REVOCABLE TRUST"]) {
    const owner: OwnerLike = { name, type: "payout", percent: 0.1, properties: ["Cottage A", "Cottage B"] };
    const request = { reportKey: "statement" as const, year: 2026, lockedMonths: [], showAccommodationProgress: true };
    const january = buildOwnerReport(owner, rows, [], settings, { ...request, month: 1 });
    const november = buildOwnerReport(owner, rows, [], settings, { ...request, month: 11 });
    for (const report of [january, november]) {
      assert.match(report.performanceHtml || "", /Full-Year Gross Rental/);
      assert.match(report.performanceHtml || "", /Cottage A<\/th>[\s\S]*?\$5,000\.00/);
      assert.match(report.performanceHtml || "", /Cottage B<\/th>[\s\S]*?\$3,000\.00/);
    }
    assert.equal(january.summary.netAccommodation, 1000);
    assert.equal(november.summary.netAccommodation, 4000);
  }
});

it("uses the monthly owner view for fresh, locked and re-opened closeout copies and restricts gross to Eran", () => {
  const rows = [reservation("Cottage A", 4000, "2026-12-10", 1)];
  const options = { reportKey: "statement" as const, year: 2026, month: 12, lockedMonths: [],
    readOnly: true, showAccommodationProgress: true, hideZeroReservations: true };
  for (const name of ["Sample", "GHO Revocable Trust", "Eran Maron"]) {
    const eran = name === "Eran Maron";
    const owner: OwnerLike = { name, type: eran ? "draft" : "payout", percent: 0.1,
      grossViewEnabled: true, properties: ["Cottage A"], recurringCharges: [{ label: "Pest Control", amount: 45 }] };
    const admin = buildOwnerReport(owner, rows, [], settings, { ...options, statementYearOverview: "admin" });
    const portal = buildOwnerReport(owner, rows, [], settings, { ...options, statementYearOverview: "owner", ownerDetailedStatement: eran });
    const oldBatch = buildOwnerReport(owner, rows, [], settings, options);
    assert.match(oldBatch.html, /Property Performance/);
    const copy = monthlyOwnerCopy(admin.html, owner);
    assert.equal(copy.replace(/\s+/g, " "), monthlyOwnerCopy(portal.html, owner).replace(/\s+/g, " "));
    for (const html of [copy, monthlyOwnerCopy(oldBatch.html, owner), monthlyOwnerCopy(layoutSavedStatement(oldBatch.html, 12), owner), monthlyOwnerCopy(copy, owner)]) {
      assert.doesNotMatch(html, /Property Performance|projected gross|gross rental|Booked Nights|Annual Summary|row-actions/i);
      assert.match(html, /December Summary/);
      assert.match(html, /Net Accommodation/);
      assert.match(html, /4,000\.00/);
      if (eran) assert.match(html, /Gross Payout/i);
      else {
        assert.doesNotMatch(html, /gross/i);
        assert.match(html, /Pest Control/);
      }
    }
  }
  assert.throws(() => monthlyOwnerCopy("<h3>Projected Gross Revenue</h3>", {}), /unsupported gross/);
});

for (const year of [2026, 2027]) it("freezes master statements independently of ACH in " + year, () => {
  const owner: OwnerLike = { _id: "case", name: "Example", type: "payout", percent: .12, properties: ["Cottage"],
    recurringCharges: [{ label: "Pest", amount: 45 }] };
  const rows = ["03", "12"].map((month, i) => reservation("Cottage", 4000, year + "-" + month + "-10", i));
  const late = [{ ownerId: "case", property: "Cottage", type: "Repair", amount: 100, year, month: 3 }];
  const request = { reportKey: "statement" as const, year, readOnly: true, statementYearOverview: "admin" as const, lockedMonths: [] };
  const original = buildOwnerReport(owner, rows, [], settings, { ...request, month: 3 });
  const changed = buildOwnerReport(owner, rows, late, settings, { ...request, month: 3 });
  close(original.summary.ownerPayout, 3475);
  close(changed.summary.ownerPayout, 3375);
  const copy = monthlyOwnerCopy(frozenStatementHtml(original.html, 3, changed.html), owner);
  assert.doesNotMatch(copy, /Repair/);
  const payment = { date: "", statementPeriod: year + "-03", timestamp: 0, amount: 347500, kind: "payout" as const, pending: false };
  assert.equal(checkStatementCopy(copy, original.summary, false, [payment], year, 3), undefined);
  assert.ok(checkStatementCopy(copy, original.summary, false, [{ ...payment, amount: 347499 }], year, 3));
  assert.ok(checkStatementCopy(copy, changed.summary, false, [], year, 3));
  for (const mode of ["open", "saved", "placeholder", "confirmed"]) {
    const lockedMonths = mode === "open" ? [] : [{ year, month: 3, depositRecorded: mode === "confirmed",
      totals: { pmc: 480, expenses: 0, recurringCharges: 45, netAccommodation: 4000, ownerPayout: mode === "placeholder" ? 0 : 3475 },
      shareId: "fixture", htmlSnapshot: original.html, expenses: [], recurring: [{ label: "Pest", amount: 45 }] }];
    const overview = buildOwnerReport(owner, rows, late, settings, { ...request, lockedMonths, statementYearOverview: "owner" });
    const annual = buildOwnerReport(owner, rows, late, settings, { reportKey: "1099", year, current1099: true, lockedMonths });
    close(overview.summary.ownerPayout, mode === "open" ? 6400 : 6500);
    close(annual.summary.ownerPayout, Number(overview.summary.ownerPayout));
    const ach = buildSummaryReport([owner], new Map([["case", rows]]), new Map([["case", late]]), settings,
      { reportKey: "summary", summaryView: "ach", month: 3, year, statementAmounts: mode === "open" ? undefined : new Map([["case", 3475]]) });
    assert.equal(ach.instructions?.[0].amount, mode === "open" ? 337500 : 347500);
  }
});

it("keeps approved reservation details and costs when current bookings change", () => {
  const owner: OwnerLike = { name: "Example", type: "payout", percent: .12, properties: ["Cottage"] };
  const march = reservation("Cottage", 4000, "2027-03-10", 0);
  const lock: import("../locked-statements").FinalMonthInput = { year: 2027, month: 3, shareId: "saved", depositRecorded: false,
    totals: { netAccommodation: 4000, ownerPayout: 3520, recurringCharges: 0, expenses: 0, pmc: 480 } };
  const master = buildOwnerReport(owner, [march], [], settings, { reportKey: "statement", year: 2027, month: 3,
    captureMonth(values, figures, _, rows) {
      Object.assign(lock.totals, values);
      lock.propertyFigures = figures;
      lock.reservationLines = rows;
    } });
  lock.htmlSnapshot = master.html;
  const annual = buildOwnerReport(owner, [reservation("Cottage", 8000, "2027-03-10", 0)], [], settings,
    { reportKey: "1099", current1099: true, year: 2027, lockedMonths: [lock] });
  close(annual.summary.grossPayout, 4000);
  close(annual.summary.ownerPayout, 3520);
  assert.doesNotMatch(annual.html, /\$8,000\.00/);
  assert.throws(() => buildOwnerReport(owner, [], [], settings, { reportKey: "statement", year: 2027,
    lockedMonths: [{ ...lock, htmlSnapshot: "", totals: { ...lock.totals, ownerPayout: 0 } }] }), /Cannot verify locked payout/);
});

import { creditedLock, creditedCopy } from "./approved-closeouts";

it("credits the archived GTI December fee once and leaves other periods and owners alone", () => {
  const owner: OwnerLike = { name: "214 - GTI GROUP TAL", type: "payout", percent: .12,
    properties: ["Cottage"], recurringCharges: [{ label: "Base", amount: 285 }] };
  const month = (year: number, month: number, who = owner) =>
    buildOwnerReport(who, [], [], settings, { reportKey: "statement", year, month });
  const dec = month(2026, 12);
  close(dec.summary.ownerPayout, 0);
  assert.match(dec.html, /Approved December closeout credit/);
  close(month(2026, 11).summary.ownerPayout, -285);
  close(month(2027, 12).summary.ownerPayout, -285);
  close(month(2026, 12, { ...owner, name: "Other" }).summary.ownerPayout, -285);
  close(month(2026, 12, { ...owner, recurringCharges: [{ label: "Base", amount: 280 }] }).summary.ownerPayout, -280);
  const overview = buildOwnerReport(owner, [], [], settings, { reportKey: "statement", year: 2026, lockedMonths: [] });
  const annual = buildOwnerReport(owner, [], [], settings, { reportKey: "1099", current1099: true, year: 2026, lockedMonths: [] });
  close(overview.summary.ownerPayout, -3135);
  close(annual.summary.ownerPayout, -3135);
  close(annual.summary.statementMonth12, 0);
  const receipt = annualPaymentReceiptHtml(2026, { ownerPayout: 26373.93, statementMonth12: 0 },
    [{ date: "08/05/2026", timestamp: new Date(2026,7,5).getTime(), pending: false, amount: 2637392, kind: "payout" }],
    "GTI GROUP LLC", true, false, owner.name);
  assert.match(receipt, /26,373\.92/);
  assert.doesNotMatch(receipt, /Planned ACH draft/);
});

it("preserves Jesse's November original and shows the separate approved closeout credit only once", () => {
  const name = "113-15 - JESSE";
  const lock = { year: 2026, month: 11, shareId: "test", depositRecorded: true,
    totals: { recurringCharges: 385, ownerPayout: -385, expenses: 0, pmc: 0, netAccommodation: 0 } };
  const html = '<dl class="payout-statement-lines payout-monthly-lines"><div><dt>Recurring charges</dt><dd>-$385.00</dd></div><div><dt>Net To Owner</dt><dd>-$385.00</dd></div></dl>';
  const updated = creditedLock(name, lock);
  const copy = creditedCopy(name, lock, html);
  close(lock.totals.ownerPayout, -385);
  close(updated.totals.ownerPayout, 0);
  assert.equal(creditedLock(name, updated), updated);
  assert.equal(creditedLock("113-15 - MATTHEW", lock), lock);
  assert.match(copy, /Credit for charges after management ended/);
  assert.equal(checkStatementCopy(copy, updated.totals, false, [], 2026, 11), undefined);
  const owner: OwnerLike = { name, type: "payout", percent: .12, properties: ["Cottage"] };
  const annual = buildOwnerReport(owner, [], [], settings, { reportKey: "1099", current1099: true, year: 2026, lockedMonths: [lock] });
  close(annual.summary.ownerPayout, 0);
});

it("reads saved short PMC and Draft Due labels without changing approved amounts", () => {
  const html = '<article class="report-document"><section class="metric-grid"><div class="metric"><span>PMC</span><strong>$15.00</strong></div><div class="metric"><span>Draft Due</span><strong>$20.00</strong></div></section></article>';
  const copy = frozenStatementHtml(html, 11);
  assert.equal(checkStatementCopy(copy, { pmc: 15, draftDue: 20 }, true, [], 2026, 11), undefined);
  assert.ok(checkStatementCopy(copy, { pmc: 16, draftDue: 20 }, true, [], 2026, 11));
});

it("shows bookings through the selected statement month and keeps the full-year view available", () => {
  const owner: OwnerLike = { name: "Example Owner", type: "payout", percent: 0.1, properties: ["Cottage A", "Cottage B"] };
  const rows = [reservation("Cottage A", 4000, "2027-07-10", 1), reservation("Cottage B", 3000, "2027-08-10", 2)];
  const request = { reportKey: "statement" as const, year: 2027, lockedMonths: [], showAccommodationProgress: true };
  const january = buildOwnerReport(owner, rows, [], settings, { ...request, month: 1, statementYearOverview: "owner" });
  const july = buildOwnerReport(owner, rows, [], settings, { ...request, month: 7, statementYearOverview: "owner" });
  const admin = buildOwnerReport(owner, rows, [], settings, { ...request, month: 1, statementYearOverview: "admin" });
  assert.notEqual(january.yearToDateHtml, july.yearToDateHtml);
  assert.match(january.html, /<header[^>]+data-monthly-statement[\s\S]*?<h1>Statement<\/h1>\s*<p>Ocean Vacations Inc<\/p>\s*<span class="statement-period">Period: 01\/01\/2027 - 01\/31\/2027<\/span>[\s\S]*?<\/header>[\s\S]*?January Summary<\/h2>/);
  const saved = layoutSavedStatement(january.html, 1, "", january.yearToDateHtml, january.html);
  assert.doesNotMatch(saved, /2027 Annual Summary/);
  const december = buildOwnerReport(owner, rows, [], settings, { ...request, month: 12, statementYearOverview: "owner" });
  assert.doesNotMatch(december.html, /2027 Annual Summary/);
  assert.match(july.html, /July Property Breakdown[\s\S]*?Cottage A[\s\S]*?\$4,000\.00/);
  assert.match(july.html, /<th>Net Acc\.<\/th><th>PMC \(10%\)<\/th><th>Management Reimbursements<\/th><th>Recurring Monthly Charges<\/th><th>Owner Payout<\/th><th>Expected By<\/th>/);
  const single = buildOwnerReport({ ...owner, properties: ["Cottage A"] }, rows.slice(0, 1), [], settings, { ...request, month: 7 });
  assert.doesNotMatch(single.html, /July Property Breakdown/);
  const julyBreakdown = july.html.match(/<!-- statement-property-breakdown-start -->[^]*?<!-- statement-property-breakdown-end -->/)?.[0] || "";
  assert.match(julyBreakdown, /Cottage A[^<]*<\/th><td>\$4,000\.00<\/td><td>-\$400\.00<\/td><td>—<\/td><td>—<\/td><td>\$3,600\.00<\/td><td>08-05-2027<\/td>/);
  assert.match(julyBreakdown, /Cottage B[^<]*<\/th><td>\$0\.00<\/td>/);

  const charged = buildOwnerReport({ ...owner, recurringCharges: [{ label: "Pest Control", amount: 45 }, { label: "Pool", amount: 90 }] }, rows,
    [160, 70, 185.59, 85, 19.74, 7.4].map((amount) => ({ ownerId: "", property: "Cottage A", type: "Service",
      notes: "", amount, year: 2027, month: 7, invoiceUrl: "https://example.com/invoice" })),
    settings, { ...request, month: 7, readOnly: true });
  const grouped = charged.html.split("<!-- statement-property-breakdown-start -->")[1].split("<!-- statement-property-breakdown-end -->")[0];
  assert.doesNotMatch(grouped, /Service|Pest Control|Pool/);
  assert.match(grouped, /Cottage A[^]*?-\$400\.00<\/td><td>-\$527\.73<\/td><td>\u2014<\/td><td>\$3,072\.27/);
  assert.match(grouped, /Owner Level Charges[^]*?-\$135\.00<\/td><td>-\$135\.00/);
  assert.match(grouped, /Total[^]*?-\$400\.00<\/td><td>-\$527\.73<\/td><td>-\$135\.00<\/td><td>\$2,937\.27/);
  assert.equal(charged.html.match(/<td>Service<\/td>/g)?.length, 6);
  const eranJuly = buildOwnerReport({ ...owner, name: "Eran Maron", type: "draft" }, rows, [], settings, { ...request, month: 7, statementYearOverview: "owner" });
  assert.match(eranJuly.html, /July Property Breakdown[\s\S]*?<th>Gross Payout<\/th><th>Net Acc\.<\/th><th>PMC<\/th><th>Cleaning Fee<\/th><th>VRBO\/Website Fee<\/th><th>Expenses<\/th><th>Amount Due<\/th>/);
  const eranSaved = layoutSavedStatement(eranJuly.html, 7);
  const eranTable = eranSaved.match(/<!-- statement-property-breakdown-start -->[^]*?<!-- statement-property-breakdown-end -->/)?.[0] || "";
  assert.match(eranTable, /Cottage A[^]*?\$4,000\.00/);
  assert.doesNotMatch(eranJuly.html + eranJuly.yearToDateHtml, /net-accommodation-exclusions/);
  assert.match(january.yearToDateHtml || "", /Net Accommodation <small class="net-accommodation-exclusions"/);
  assert.doesNotMatch(eranTable, /Recurring Charges|Owner-level charges/);
  assert.match(december.html, /December Property Breakdown/);
  const published = buildOwnerReport(owner, rows, [], settings, { reportKey: "1099", current1099: true, year: 2027 });
  assert.match(published.html, /<\/header>[\s\S]*Property Breakdown[\s\S]*Cottage A[\s\S]*\$4,000\.00[\s\S]*Cottage B[\s\S]*\$3,000\.00[\s\S]*Total<\/th><td>\$7,000\.00/);
  assert.doesNotMatch(layoutSavedStatement(december.html, 12, "", december.yearToDateHtml, december.html), /2027 Annual Summary/);
  assert.match(saved, /<header[^>]*>[\s\S]*?class="statement-period"[\s\S]*?<\/header>[\s\S]*?January Summary<\/h2>/);
  assert.equal(saved.match(/class="statement-period"/g)?.length, 1);
  for (const html of [january.html, december.html, saved, layoutSavedStatement(december.html, 12)]) {
    assert.match(html, /payout-monthly-lines"[^>]*>[\s\S]*?<dt>Net Accommodation <small class="net-accommodation-exclusions"/);
    assert.equal(html.match(/class="net-accommodation-exclusions"/g)?.length, 1);
    assert.doesNotMatch(html, /Net Accommodation represents/);
  }
  assert.doesNotMatch(january.yearToDateHtml || "", /\$4,000\.00|\$3,000\.00/);
  assert.match(july.yearToDateHtml || "", /Cottage A<\/th>[\s\S]*?\$4,000\.00/);
  assert.doesNotMatch(july.yearToDateHtml || "", /\$3,000\.00/);
  const fullYear = buildOwnerReport(owner, rows, [], settings, { ...request, statementYearOverview: "owner" });
  assert.match(fullYear.yearToDateHtml || "", /Annual Summary[\s\S]*?\$7,000\.00/);
  assert.doesNotMatch(january.yearToDateHtml || "", /Gross Payout|Projected/);
  assert.match(admin.yearToDateHtml || "", /<th data-admin-year-gross>Gross Payout/);
  assert.doesNotMatch(ownerStatementHtml(admin.html, false), /Gross Payout/);
  assert.equal(january.summary.netAccommodation, 0);
  assert.equal(july.summary.netAccommodation, 4000);
});

it("matches the annual overview to End of Year with later bookings and scheduled expenses", () => {
  const owner: OwnerLike = { name: "Sample Owner", type: "payout", percent: 0.12, properties: ["Cottage"],
    recurringCharges: [{ label: "Pest Control", amount: 45 }] };
  for (const year of [2026, 2027, 2028]) {
    const rows = [reservation("Cottage", 4000, year + "-03-10", 0), reservation("Cottage", 3000, year + "-12-02", 0)];
    const expenses = [{ ownerId: "test", property: "Cottage", type: "Repair", amount: 100, year, month: 11 }];
    const report = buildOwnerReport(owner, rows, expenses, settings, { reportKey: "statement", year,
      statementYearOverview: "owner", showAccommodationProgress: true, annualAchEntries: [], lockedMonths: [] });
    const annual = buildOwnerReport(owner, rows, expenses, settings, { reportKey: "1099", year, current1099: true, lockedMonths: [] });
    assert.equal(report.summary.netAccommodation, 7000);
    assert.equal(annual.summary.pmc, 840);
    assert.equal(annual.summary.ownerPayout, 5520);
    assert.equal(report.summary.ownerPayout, annual.summary.ownerPayout);
    assert.match(report.yearToDateHtml || "", /Recurring Charges<\/dt><dd>-\$540\.00/);
    assert.match(report.yearToDateHtml || "", /Net To Owner<\/dt><dd>\$5,520\.00/);
    assert.match(report.yearToDateHtml || "", /No ACH transactions on file/);
  }
});

it("limits the owner overview to recurring charges and income through the selected month", () => {
  const owner: OwnerLike = { name: "Sample Owner", type: "payout", percent: 0.12, properties: ["Cottage"],
    allowStatementGrossSummary: true, recurringCharges: [{ label: "Pest Control", amount: 385 }] };
  const rows = [
    reservation("Cottage", 700, "2027-01-03", 0),
    reservation("Cottage", 1200, "2027-02-03", 0)
  ];
  const request = { reportKey: "statement" as const, year: 2027, month: 1, lockedMonths: [],
    showAccommodationProgress: true, statementYearOverview: "owner" as const };
  const january = buildOwnerReport(owner, rows, [], settings, { ...request, overviewThroughMonth: 1 });
  const february = buildOwnerReport(owner, rows, [], settings, { ...request, month: 2, overviewThroughMonth: 2 });
  assert.match(january.yearToDateHtml || "", /Recurring Charges<\/dt><dd>-\$385\.00/);
  assert.match(february.yearToDateHtml || "", /Recurring Charges<\/dt><dd>-\$770\.00/);
  assert.match(january.yearToDateHtml || "", /Net Accommodation <small class="net-accommodation-exclusions"[^>]*>[^<]+<\/small><\/dt><dd>\$700\.00/);
  assert.match(february.yearToDateHtml || "", /Net Accommodation <small class="net-accommodation-exclusions"[^>]*>[^<]+<\/small><\/dt><dd>\$1,900\.00/);
});

it("builds live net review charges from locked months and current drafts", () => {
  const owner: OwnerLike = { name: "Sample Owner", type: "payout", percent: 0.12, properties: ["Cottage"],
    recurringCharges: [{ label: "Pest Control", amount: 385 }] };
  const expenses = [
    { ownerId: "test", property: "Cottage", type: "Edited January Repair", amount: 999, year: 2027, month: 1 },
    { ownerId: "test", property: "Cottage", type: "February Repair", amount: 80, year: 2027, month: 2, invoiceUrl: "/api/invoices/1234567890abcdef12345678" },
    { ownerId: "test", property: "Cottage", type: "March Repair", amount: 141, year: 2027, month: 3 }
  ];
  const report = buildOwnerReport(owner, [], expenses, settings, {
    reportKey: "statement", year: 2027, month: 2, showAccommodationProgress: true, statementYearOverview: "owner",
    lockedMonths: [{
      year: 2027, month: 1, shareId: "january", depositRecorded: true,
      totals: { netAccommodation: 0, pmc: 0, expenses: 40, recurringCharges: 300, ownerPayout: -340 },
      expenses: [{ property: "Cottage", type: "Locked January Repair", amount: 40, invoiceUrl: "/api/invoices/abcdef1234567890abcdef12" }],
      recurring: [{ label: "Locked Pest Control", amount: 300 }]
    }]
  });
  assert.match(report.netReviewHtml || "", /Property Expenses - \$120\.00[\s\S]*Locked January Repair[\s\S]*February Repair/);
  assert.match(report.netReviewHtml || "", /Locked January Repair[\s\S]*?href="\/api\/invoices\/abcdef1234567890abcdef12"/);
  assert.match(report.netReviewHtml || "", /February Repair[\s\S]*?href="\/api\/invoices\/1234567890abcdef12345678"/);
  assert.match(report.netReviewHtml || "", /Recurring Charges - \$685\.00[\s\S]*Locked Pest Control/);
  assert.doesNotMatch(report.netReviewHtml || "", /Edited January Repair|March Repair/);
});

it("keeps gross summaries admin-only despite old owner opt-ins", () => {
  const owner: OwnerLike = { name: "Example Owner", type: "payout", percent: 0.12, properties: ["Cottage"], projectedRevenue: 90000 };
  const rows = [{ ...reservation("Cottage", 700, "2026-07-01", 0), totalPayout: 1000, cleaningFare: 100 }];
  const request = { reportKey: "statement" as const, year: 2026, month: 12, lockedMonths: [], showAccommodationProgress: true,
    statementYearOverview: "owner" as const };
  const standard = buildOwnerReport(owner, rows, [], settings, request);
  const optedIn = buildOwnerReport({ ...owner, grossViewEnabled: true }, rows, [], settings, request);
  const ownerCopy = ownerStatementHtml(optedIn.yearToDateHtml || "", false, false, true);
  assert.deepEqual(optedIn.summary, standard.summary);
  assert.doesNotMatch(standard.html, /2026 Gross Revenue Summary/);
  const admin = buildOwnerReport(owner, rows, [], settings, { ...request, statementYearOverview: "admin" });
  assert.match(admin.html, /data-statement-detail>Accommodation taxes/);
  const limitedCopy = ownerStatementHtml(admin.html, false);
  assert.doesNotMatch(limitedCopy, /data-statement-detail|Accommodation taxes<\/th>|2026 Gross Revenue Summary/);
  assert.doesNotMatch(optedIn.html, /2026 Gross Revenue Summary/);
  assert.doesNotMatch(ownerStatementHtml(optedIn.yearToDateHtml || "", false), /2026 Gross Revenue Summary/);
  assert.doesNotMatch(ownerCopy, /Projected Gross Revenue|Gross Rentals|Gross Revenue Summary/);
  assert.match(admin.yearToDateHtml || "", /Projected Gross Revenue/);
  const gho = { ...owner, name: "GHO Revocable Trust", properties: ["NMB - 1501", "NMB - 1502"] };
  assert.doesNotMatch(buildOwnerReport(gho, rows, [], settings, request).yearToDateHtml || "", /Gross Revenue Summary|Gross Payout/);
  assert.match(buildOwnerReport(gho, rows, [], settings, { ...request, statementYearOverview: "admin" }).yearToDateHtml || "", /Gross Payout/);
  assert.doesNotMatch(buildOwnerReport({ ...gho, grossViewEnabled: true }, rows, [], settings, request).yearToDateHtml || "", /2026 Gross Revenue Summary/);
  assert.doesNotMatch(ownerStatementHtml('<table><thead><tr><th>Property</th><th data-owner-gross>Gross Payout</th></tr></thead><tbody><tr><td>GHO</td><td>$1,000</td></tr></tbody></table>', false), /Gross Payout|1,000/);
});

it("shows draft property figures in Eran's full-year summary", () => {
  const owner: OwnerLike = { name: "Eran Maron", type: "draft", percent: 0.1, properties: ["Cottage A", "Cottage B"] };
  const rows = [reservation("Cottage A", 4000, "2027-07-10", 1), reservation("Cottage B", 3000, "2027-08-10", 2)];
  for (const view of ["admin", "owner"] as const) {
    const report = buildOwnerReport(owner, rows, [], settings, {
      reportKey: "statement", year: 2027, ...(view === "admin" ? { month: 12 } : {}), lockedMonths: [], showAccommodationProgress: true,
      statementYearOverview: view, ownerDetailedStatement: true
    });
    const overview = report.yearToDateHtml || "";
    assert.match(overview, /<tfoot><tr><th scope="row">Totals<\/th><td>\$7,000\.00<\/td>(?:<td>[^<]+<\/td>){6}<\/tr><\/tfoot>/);
    assert.doesNotMatch(overview, /<dt>Gross Payout<\/dt>/);
    assert.match(overview, /Cottage A<\/th>[\s\S]*?\$4,000\.00/);
    assert.match(overview, /Cleaning Fee[\s\S]*Vrbo\/Website Fee[\s\S]*Net Accommodation[\s\S]*PMC[\s\S]*Draft Due/);
    assert.doesNotMatch(overview, /Recurring Charges/);
    assert.doesNotMatch(ownerStatementHtml(overview, false), /\$7,000\.00/);
  }
});

it("restores invoice links within the original property expense rows", () => {
  const expenses = ["Cottage A", "Cottage B"].map((property, index) => ({
    ownerId: "test", year: 2026, month: 11, property, type: "Repair", amount: 50,
    invoiceUrl: `/api/invoices/${String(index + 1).repeat(24)}`
  }));
  const propertyTable = (property: string) => `<section class="property-section"><h2>${property}</h2><table>
    <thead><tr><th>Type</th><th>Note</th><th>Vendor</th><th>Amount</th></tr></thead>
    <tbody><tr><td>Repair</td><td></td><td></td><td>$50.00</td></tr>
    <tr><td>Unattached</td><td></td><td></td><td>$5.00</td></tr></tbody></table></section>`;
  const restored = restoreArchivedStatementInvoices(propertyTable("Cottage A") + propertyTable("Cottage B"), expenses);
  assert.match(restored, /Cottage A<\/h2>[^]*?invoices\/111111111111111111111111/);
  assert.match(restored, /Cottage B<\/h2>[^]*?invoices\/222222222222222222222222/);
  assert.match(restored, /Unattached<\/td><td><\/td><td><\/td><td>\$5\.00<\/td><td><\/td>/);
});

it("fills a single missing locked property amount from the reconciled remainder", () => {
  const properties = ["NMB - 3104-1", "NMB - 3104-2", "NMB - 3104-3"];
  const owner: OwnerLike = { name: "Three cottages", type: "payout", properties };
  const split = (property: string, amount: string) => `<section class="property-section"><span>Property</span><h2>${property}</h2>
    <span>Net Accommodation</span><strong>${amount}</strong></section>`;
  const locked = {
    year: 2026, month: 6, shareId: "june", depositRecorded: true,
    totals: { netAccommodation: 114725.54, pmc: 0, expenses: 0, recurringCharges: 0, ownerPayout: 114725.54 },
    htmlSnapshot: split(properties[0], "$46,130.33") + split(properties[1], "$46,750.87")
  };
  const render = (htmlSnapshot: string) => buildOwnerReport(owner, [], [], settings, {
    reportKey: "statement", year: 2026, month: 12, showAccommodationProgress: true,
    statementYearOverview: "owner", lockedMonths: [{ ...locked, htmlSnapshot }]
  }).yearToDateHtml || "";
  assert.match(render(locked.htmlSnapshot), /3104-3<\/th>\s*<td>\$21,844\.34<\/td>/);
  assert.match(render(split(properties[0], "$46,130.33")), /3104-3<\/th>\s*<td>—<\/td>/);
});

it("prints the calendar year for annual reports without changing the managed months", () => {
  const owner: OwnerLike = { name: "115C-15 - Chris", type: "payout", properties: ["Cottage"] };
  const report = buildOwnerReport(owner, [], [], settings, { reportKey: "1099", year: 2026, current1099: true });
  assert.equal(report.summary.firstStatementMonth, 3);
  assert.match(report.html, /Period: 01\/01\/2026 - 12\/31\/2026/);
  const saved = report.html.replace("Period: 01/01/2026", "Period: 03/01/2026");
  assert.match(ownerAnnualReportHtml(saved, false, false) || "", /Period: 01\/01\/2026 - 12\/31\/2026/);
});

it("brings Eran’s saved statement invoices into the owner overview", () => {
  const owner: OwnerLike = { name: "Eran Maron", type: "draft", properties: ["Cottage"] };
  const saved = '<section class="property-section"><h2>Cottage</h2><table><thead><tr><th>Type</th><th>Note</th><th>Vendor</th><th>Amount</th><th>Invoice</th></tr></thead><tbody><tr><td>Repair</td><td>Switch &amp; outlet</td><td>Vendor</td><td>$100.00</td><td><a href="/api/invoices/111111111111111111111111?shareId=old">Invoice</a></td></tr></tbody></table></section>';
  for (const expenses of [[], [{ property: "Cottage", type: "Repair", notes: "Switch & outlet", vendor: "Vendor", amount: 100 }]]) {
    const report = buildOwnerReport(owner, [], [], settings, {
      reportKey: "statement", year: 2026, showAccommodationProgress: true,
      statementYearOverview: "owner", ownerDetailedStatement: true, lockedMonths: [{
        year: 2026, month: 6, shareId: "old", depositRecorded: true, expenses, htmlSnapshot: saved,
        totals: { netAccommodation: 0, pmc: 0, expenses: 100, recurringCharges: 0, ownerPayout: 0 }
      }]
    });
    assert.match(report.netReviewHtml || "", /Switch &amp; outlet[^]*?href="\/api\/invoices\/111111111111111111111111"/);
    assert.doesNotMatch(report.netReviewHtml || "", /shareId/);
  }
});

it("recovers a locked November draft breakdown when the snapshot has no reservation tables", () => {
  const owner: OwnerLike = { name: "Eran Maron", type: "draft", percent: 0.12, properties: ["Cottage A", "Cottage B"] };
  const rows = [reservation("Cottage A", 1000, "2026-11-10", 0)];
  const request = { reportKey: "statement" as const, year: 2026, month: 11 };
  const current = buildOwnerReport(owner, rows, [], settings, request);
  const locked = buildOwnerReport(owner, rows, [], settings, { ...request, lockedMonths: [{
    year: 2026, month: 11, shareId: "november", depositRecorded: true, htmlSnapshot: "",
    totals: { netAccommodation: Number(current.summary.netAccommodation), pmc: Number(current.summary.pmc),
      expenses: 25, recurringCharges: 0, ownerPayout: 0 },
    expenses: [{ property: "Cottage A", type: "Repair", amount: 25 }]
  }] });
  const breakdown = locked.html.match(/<!-- statement-property-breakdown-start -->[^]*?<!-- statement-property-breakdown-end -->/)?.[0] || "";
  assert.match(breakdown, /Cottage A[^<]*<\/th><td>\$1,000\.00<\/td>[^]*?<td>\$25\.00<\/td>/);
  assert.match(breakdown, /Cottage B[^<]*<\/th><td>\$0\.00<\/td>/);
});

it("shows a negative owner payout and keeps both reservation tables in an expense-only month", () => {
  const owner: OwnerLike = { name: "Example Owner", type: "payout", percent: 0.12, properties: ["Cottage A", "Cottage B"] };
  const report = buildOwnerReport(owner, [], [
    { ownerId: "", property: "Owner", type: "Repairs", amount: 2071.98, year: 2026, month: 11 }
  ], settings, { reportKey: "statement", year: 2026, month: 11 });
  assert.equal(report.summary.ownerPayout, -2071.98);
  assert.match(report.html, /<tfoot><tr><th scope="row">Total<\/th><td>\$0\.00<\/td><td>\$0\.00<\/td><td>-\$2,071\.98<\/td><td>\$0\.00<\/td><td>-\$2,071\.98<\/td>/);
  assert.equal((report.html.match(/No reservations found\./g) || []).length, 2);
});

it("uses a saved zero website fee for manual draft bookings", () => {
  const owner: OwnerLike = { name: "Eran Maron", type: "draft", percent: 0.12, properties: ["Cottage A", "Cottage B"] };
  const row = { ...reservation("Cottage A", 62100, "2027-05-15", 0), source: "Manual", platform: "Manual",
    manualAccommodation: 55000, rowTaxTotal: 6600, manualCleaningFare: 500, manualWebsiteFee: 0 };
  const report = buildOwnerReport(owner, [row], [], settings, { reportKey: "statement", year: 2027, month: 5 });
  assert.equal(report.summary.websiteVrboFee, 0);
  assert.equal(report.summary.pmc, 5500);
  assert.equal(report.summary.draftDue, 6000);
});

it("reconciles Eran's locked draft totals and groups owner-level expenses", () => {
  const owner: OwnerLike = { name: "Eran Maron", type: "draft", percent: 0.12, properties: ["Cottage A", "Cottage B"] };
  const htmlSnapshot = '<dl class="payout-statement-lines payout-monthly-lines"><div><dt>Net Accommodation</dt><dd>$11,626.23</dd></div><div><dt>Cleaning fees</dt><dd>$2,500.00</dd></div><div><dt>VRBO/Website Fee</dt><dd>$31.09</dd></div><div><dt>Draft Due</dt><dd>$6,961.42</dd></div></dl>';
  const report = buildOwnerReport(owner, [], [], settings, {
    reportKey: "statement", year: 2026, month: 11, lockedMonths: [{
      year: 2026, month: 11, shareId: "november", depositRecorded: true, htmlSnapshot,
      totals: { netAccommodation: 11626.23, pmc: 1395.15, expenses: 3035.18, recurringCharges: 0, ownerPayout: 0 },
      expenses: [{ type: "Repair", property: "Owner", notes: "Shared charge", amount: 516.47 },
        { type: "Repair", property: "Owner", amount: 75 }, { type: "Service", property: "Owner", amount: 75 }]
    }]
  });
  assert.equal(report.html.match(/Owner Level Charges/g)?.length, 1);
  assert.doesNotMatch(report.html.split("November Property Breakdown").at(-1)!.split("</table>")[0], /Shared charge|Repair|Service/);
  assert.match(report.html, /Owner Level Charges[^]*?<td>\$666\.47<\/td><td>\$666\.47<\/td>/);
  assert.match(report.html, /<tfoot><tr><th scope="row">Total<\/th><td>—<\/td><td>\$11,626\.23<\/td><td>\$1,395\.15<\/td><td>\$2,500\.00<\/td><td>\$31\.09<\/td><td>\$3,035\.18<\/td><td>\$6,961\.42<\/td>/);
});

it("uses the same saved May expense ledger in annual reports and the owner overview", () => {
  const owner: OwnerLike = { name: "Example Owner", type: "payout", percent: 0.12, properties: ["Cottage A"] };
  const lockedMonths = [{ year: 2026, month: 5, shareId: "may", depositRecorded: true,
    totals: { netAccommodation: 0, pmc: 0, expenses: 150, recurringCharges: 0, ownerPayout: -150 },
    expenses: [{ type: "Saved May adjustment", property: "Cottage A", amount: 150 }] }];
  const expenses = [{ ownerId: "", year: 2026, month: 5, type: "Live-only adjustment", property: "Cottage A", amount: 12 }];
  const annual = buildOwnerReport(owner, [], expenses, settings, { reportKey: "1099", year: 2026, current1099: true, lockedMonths });
  const overview = buildOwnerReport(owner, [], expenses, settings, { reportKey: "statement", year: 2026, month: 5,
    statementYearOverview: "owner", lockedMonths });
  for (const html of [annual.html, overview.netReviewHtml || ""]) {
    assert.match(html, /Saved May adjustment/i);
    assert.doesNotMatch(html, /Live-only adjustment/i);
  }
});


it("shows the ten signed 2026 approvals once, without changing recorded ACH or monthly net", () => {
  const fixtures: [string, number, number, number, string][] = [
    ["113-13 - CARL", 51739.18, 5178419, -45, "$51,739.19"],
    ["Nicole Brokaw Wood", 66568.20, 6408731, 2768.84, "$66,856.15"],
    ["GSD Investments LLC", 29423.81, 2931381, -45, "$29,268.81"],
    ["3104 - Jacob Zroya", 89302.20, 8943719, -135, "$89,302.19"],
    ["Jeffrey Ray Jones", 77635.12, 7768012, -195, "$77,485.12"],
    ["GHO Revocable Trust", 53854.07, 5936491, 0, "$59,364.91"],
    ["Kobi - 508/1-2", 34886.23, 3510624, -220, "$34,886.24"],
    ["214 - GTI Group Tal", 26088.93, 2637392, -285, "$26,088.92"],
    ["469C - Assaf", 6791.14, 679115, 0, "$6,791.15"],
    ["V and C LLC", 8713.40, 875840, 0, "$8,758.40"]
  ];
  for (const [name, ownerPayout, amount, statementMonth12, expected] of fixtures) {
    const summary = Object.freeze({ ownerPayout, statementMonth12 });
    const date = "12/07/2026";
    const entries = [{ date, timestamp: dateValue(date), amount, pending: false, kind: "payout" as const }];
    for (const overview of [false, true]) {
      const html = annualPaymentReceiptHtml(2026, summary, entries, name, true, overview);
      assert.ok(html.includes("Final net to owner after adjustments</dt><dd>" + expected), name);
      assert.equal(html.split("Final net to owner after adjustments").length, 2);
      assert.ok(html.endsWith("<dd>$0.00</dd></div>"), name);
      assert.equal(entries[0].amount, amount);
    }
    const statement = annualPaymentReceiptHtml(2026, summary, entries, name, true, true, name, true);
    assert.ok(statement.includes(expected));
    assert.doesNotMatch(statement, /ACH processed|Planned ACH/);
    if (statementMonth12) {
      const jan = "01/05/2027";
      const settled = annualPaymentReceiptHtml(2026, summary, [...entries, {
        date: jan, timestamp: dateValue(jan), amount: Math.round(Math.abs(statementMonth12) * 100),
        kind: statementMonth12 < 0 ? "draft" : "payout", pending: false
      }], name, true, true);
      assert.ok(settled.includes("Final net to owner after adjustments</dt><dd>" + expected), name);
      assert.doesNotMatch(settled, /Planned ACH/);
      assert.ok(settled.endsWith("<dd>$0.00</dd></div>"), name);
    }
    const changed = [{ ...entries[0], amount: amount + 100 }];
    assert.doesNotMatch(annualPaymentReceiptHtml(2026, summary, changed, name, true), /Approved rounding/);
    assert.doesNotMatch(annualPaymentReceiptHtml(2027, summary, entries, name, true), /Final net to owner/);
  }
});

it("retains the prior-period credit on the owner copy and only in full-year statement summaries", () => {
  const owner: OwnerLike = { name: "1463 - Nicole", w9LegalName: "Nicole Brokaw Wood", type: "payout", percent: 0.12, properties: ["Cottage"] };
  const lockedMonths = [63799.36, 2768.84].map((ownerPayout, index) => ({
    year: 2026, month: 11 + index, shareId: String(index), depositRecorded: true,
    totals: { netAccommodation: ownerPayout, pmc: 0, expenses: 0, recurringCharges: 0, ownerPayout }
  }));
  const request = { year: 2026, lockedMonths, statementYearOverview: "owner" as const, showAccommodationProgress: true,
    annualAchEntries: [{ date: "12/07/2026", kind: "payout" as const, amount: 6408731, pending: false }] };
  const annual = buildOwnerReport(owner, [], [], settings, { ...request, reportKey: "1099", current1099: true, annualRecipientCopy: true });
  const report = buildOwnerReport(owner, [], [], settings, { ...request, reportKey: "statement" });
  const monthly = buildOwnerReport(owner, [], [], settings, { ...request, reportKey: "statement", month: 12 });
  for (const html of [ownerAnnualReportHtml(annual.html, false, false), report.yearToDateHtml, report.html]) {
    assert.ok(html?.includes("Prior-period owner credit</dt><dd>$287.95"));
    assert.ok(html?.includes("Final net to owner after adjustments</dt><dd>$66,856.15"));
  }
  assert.doesNotMatch(monthly.html, /Prior-period owner credit/);
});

it("reconciles the final January draft against the annual owner net", () => {
  const date = "12/05/2026";
  const receipt = annualPaymentReceiptHtml(2026, { ownerPayout: 77635.12, statementMonth12: -195 },
    [{ date, timestamp: dateValue(date), kind: "payout", amount: 7768012, pending: false },
      { date: "01/05/2027", timestamp: dateValue("01/05/2027"), kind: "draft", amount: 4500, pending: true }], "Jeffrey Ray Jones");
  assert.match(receipt, /Recorded pending ACH<\/dt><dd>-\$45\.00/);
  assert.match(receipt, /December statement draft due to Ocean Vacations<\/dt><dd>\$195\.00/);
  assert.match(receipt, /Prior-period ACH reconciliation difference<\/dt><dd>\$150\.00/);
  assert.match(receipt, /ACH total including recorded pending<\/dt><dd>\$77,635\.12/);
  assert.match(receipt, /Calculated ACH balance after recorded pending<\/dt><dd>-\$150\.00/);
});

it("reconciles Carl's Ocean Vacations ACH without adding the Vrbo deposit to ACH", () => {
  const date = "12/05/2026";
  const html = annualPaymentReceiptHtml(2026, { ownerPayout: 51739.18, statementMonth12: -45.01, directVrboDeposit: 2527.87 },
    [{ date, timestamp: dateValue(date), kind: "payout", amount: 5178419, pending: false }], "Carl H. Richards");
  assert.match(html, /ACH processed<\/dt><dd>\$51,784\.19/);
  assert.match(html, /Calculated full-year ACH balance<\/dt><dd>-\$45\.01/);
  assert.doesNotMatch(html, /Recorded pending ACH/);
  assert.doesNotMatch(html, /\$2,527\.87|\$54,312\.06/);
});

it("shows the approved 7401 waiver separately from processed ACH", () => {
  const date = "12/07/2026";
  const entries = [{ date, timestamp: dateValue(date), kind: "payout" as const, amount: 875840, pending: false }];
  const receipt = annualPaymentReceiptHtml(2026, { ownerPayout: 8713.40 }, entries, "V and C LLC");
  assert.match(receipt, /ACH processed<\/dt><dd>\$8,758\.40/);
  assert.match(receipt, /Approved overpayment recovery waived<\/dt><dd>\$45\.00/);
  assert.match(receipt, /Closeout balance<\/dt><dd>\$0\.00/);
  assert.doesNotMatch(annualPaymentReceiptHtml(2026, { ownerPayout: 8713.41 }, entries, "V and C LLC"), /waived/);
});

it("projects the January 5 statement draft without adding it to processed ACH", () => {
  const date = "12/07/2026";
  const summary = { ownerPayout: 52025.69, statementMonth12: -545 };
  const entries = [{ date, timestamp: dateValue(date), kind: "payout" as const, amount: 5257069, pending: false }];
  const html = annualPaymentReceiptHtml(2026, summary, entries, "Chris", true);
  assert.match(html, /ACH processed<\/dt><dd>\$52,570\.69/);
  assert.match(html, /Planned ACH draft · Jan 5, 2027<\/dt><dd>-\$545\.00/);
  assert.match(html, /Projected net ACH after Jan 5<\/dt><dd>\$52,025\.69/);
  assert.match(html, /Remaining balance after planned Jan 5 ACH<\/dt><dd>\$0\.00/);
  const jan5 = "01/05/2027";
  const draft = { date: jan5, timestamp: dateValue(jan5), kind: "draft" as const, amount: 54500, pending: true };
  assert.doesNotMatch(annualPaymentReceiptHtml(2026, summary, [...entries, draft], "Chris", true), /Planned ACH draft/);
  assert.doesNotMatch(annualPaymentReceiptHtml(2026, summary, [...entries, { ...draft, pending: false }], "Chris", true), /Planned ACH draft/);
  assert.doesNotMatch(annualPaymentReceiptHtml(2026, summary, entries, "Eran Maron"), /Planned ACH draft/);
});

it("uses statement-period ACH and preserves approved closeouts", () => {
  const payout = (date: string, amount: number) => ({ date, timestamp: dateValue(date), kind: "payout" as const, amount, pending: false });
  const chris = annualPaymentReceiptHtml(2026, { ownerPayout: 52025.69, statementMonth12: -545, firstStatementMonth: 3 },
    [payout("03/05/2026", 76387), payout("12/07/2026", 5257069)], "Chris", true);
  assert.match(chris, /ACH processed<\/dt><dd>\$52,570\.69/);
  const gsd = annualPaymentReceiptHtml(2026, { ownerPayout: 29423.81, statementMonth12: -45 },
    [payout("12/07/2026", 2931381)], "GSD Investments LLC", true);
  assert.match(gsd, /Planned ACH draft[^<]*<\/dt><dd>-\$45\.00/);
  assert.match(gsd, /Closeout balance after approved reconciliation<\/dt><dd>\$0\.00/);
  const yen = annualPaymentReceiptHtml(2026, { ownerPayout: 15085.19, statementMonth12: -45, agreedAnnualPayout: 1 },
    [payout("09/04/2026", 1508519)], "Yen C. French", true);
  assert.doesNotMatch(yen, /Planned ACH draft/);
  const gho = annualPaymentReceiptHtml(2026, { ownerPayout: 53854.07, statementMonth12: 0 },
    [payout("12/07/2026", 5936491)], "GHO Revocable Trust", true);
  assert.match(gho, /Previously approved ACH reconciliation<\/dt><dd>\$5,510\.83/);
  assert.match(gho, /Approved rounding adjustment<\/dt><dd>\$0\.01/);
  assert.match(gho, /Closeout balance after approved reconciliation<\/dt><dd>\$0\.00/);
});

it("reconciles Jeff's approved prior-period closeout and keeps the December draft", () => {
  const date = "12/07/2026";
  const entries = [{ date, timestamp: dateValue(date), kind: "payout" as const, amount: 7768012, pending: false }];
  const summary = { ownerPayout: 77635.12, statementMonth12: -195 };
  for (const name of ["Jeffrey Ray Jones", "827B - Jeff"]) {
    const receipt = annualPaymentReceiptHtml(2026, summary, entries, name, true);
    assert.match(receipt, /ACH processed<\/dt><dd>\$77,680\.12/);
    assert.match(receipt, /Planned ACH draft[^<]*<\/dt><dd>-\$195\.00/);
    assert.match(receipt, /Previously approved ACH reconciliation<\/dt><dd>-\$150\.00/);
    assert.match(receipt, /Closeout balance after approved reconciliation<\/dt><dd>\$0\.00/);
    assert.doesNotMatch(annualPaymentReceiptHtml(2026, { ...summary, ownerPayout: 77485.12 }, entries, name, true),
      /Previously approved ACH reconciliation/);
    const settled = annualPaymentReceiptHtml(2026, summary, [...entries, {
      date: "01/05/2027", timestamp: dateValue("01/05/2027"), kind: "draft", amount: 19500, pending: false
    }], name, true);
    assert.doesNotMatch(settled, /Planned ACH draft/);
    assert.match(settled, /Closeout balance after approved reconciliation<\/dt><dd>\$0\.00/);
  }
});

it("compares half-cent payouts at the same precision as the statement without a penny tolerance", () => {
  const payout = 6051.50 * .85 - 410;
  const html = '<dl class="payout-statement-lines payout-monthly-lines"><dt>Net To Owner</dt><dd>$4,733.78</dd></dl>';
  assert.equal(checkStatementCopy(html, { ownerPayout: payout }, false, [], 2026, 8), undefined);
  assert.ok(checkStatementCopy(html, { ownerPayout: 4733.77 }, false, [], 2026, 8));
  assert.ok(checkStatementCopy(html, { ownerPayout: 4733.79 }, false, [], 2026, 8));
  assert.ok(checkStatementCopy(html, {}, false, [], 2026, 8));
});

it("creates one accountant page per owner and keeps the regular annual report unchanged", async () => {
  const owner: OwnerLike = { name: "Carl H. Richards", type: "payout", percent: .12, properties: ["Cottage"] };
  const rows = [reservation("Cottage", 63579.41, "2026-07-01", 0)];
  const pages: AccountantPage[] = [];
  const base = { statementPeriod: "2026-07", date: "2026-08-05", pending: false, kind: "payout" as const, amount: 5178419 };
  const request = { reportKey: "1099" as const, year: 2026, current1099: true, lockedMonths: [],
    annualAchEntries: [base, { ...base, amount: 4500, kind: "draft" as const, pending: true },
      { ...base, returned: "NSF" }, { ...base, statementPeriod: "2025-12" }] };
  const original = buildOwnerReport(owner, rows, [], settings, request);
  const capture = { ...request, captureAccountantPage: (page: AccountantPage) => pages.push(page) };
  assert.deepEqual(buildOwnerReport(owner, rows, [], settings, capture), original);
  buildOwnerReport({ ...owner, name: "Eran Maron", type: "draft" }, rows, [], settings, capture);
  assert.equal(pages.length, 1);
  assert.equal(pages[0].net, 63579.41);
  assert.equal(pages[0].processedCents, 5178419);
  const example = { ...pages[0], pmc: 7629.54, recurring: 945, expenses: 1965.69, cleaning: 1300 };
  assert.deepEqual(accountantRows(example).slice(-3), [["Statement Net", 5173918],
    ["Processed ACH minus Statement Net", 4501], ["Processed ACH Total", 5178419]]);
  const matched = { ...example, processedCents: 5173918 };
  assert.equal(accountantRows(matched).length, 6);
  const pdf = await AccountantDocument.load(await accountantPdf([{ ...example, ssn: "000-00-0000" }, { ...matched, taxIdPending: true },
    { ...example, processedCents: null, address: "First\nSecond\nThird\nFourth\nFifth", dba: "Example", ein: "00-0000000" }]));
  assert.equal(pdf.getPageCount(), 3);
  for (const [index, label] of ["SSN 000-00-0000", "Tax ID pending", "EIN 00-0000000"].entries()) {
    const contents = pdf.getPage(index).node.Contents();
    assert.ok(contents instanceof PDFArray);
    const stream = pdf.context.lookup(contents.get(0));
    assert.ok(stream instanceof PDFRawStream);
    const decoded = decodePDFRawStream(stream).decode();
    assert.ok(Buffer.from(decoded).toString("latin1").includes(Buffer.from(label).toString("hex").toUpperCase()));
  }
  for (const page of pdf.getPages()) assert.deepEqual(page.getSize(), { width: 612, height: 792 });
});

it("includes managed owners and keeps 120-14 out of the 2026 accountant packet only", () => {
  for (const name of ["120-14-Lora Sullins", "120-14 - Lora", "120-14"]) {
    assert.equal(managedForAccountantYear({ name, managementStartMonth: "" }, 2026), false);
    assert.equal(managedForAccountantYear({ name }, 2027), true);
  }
  for (const name of ["1463 - Nicole", "827B - Jeff", "1552 - Yen", "GHO Revocable Trust"]) {
    assert.equal(managedForAccountantYear({ name }, 2026), true);
  }
  assert.equal(managedForAccountantYear({ name: "Other", managementStartMonth: "2027-01" }, 2026), false);
});

it("prints complete W-9 IDs with leading zeros and rejects masked SSNs", () => {
  assert.equal(accountantIdLine({ ein: "000000000" }), "EIN 00-0000000");
  assert.equal(accountantIdLine({ ein: "00-0000000" }), "EIN 00-0000000");
  assert.equal(accountantIdLine({ ssn: "000-00-0000" }), "SSN 000-00-0000");
  assert.equal(accountantIdLine({ ssn: "0000" }), "Tax ID unavailable");
  assert.equal(accountantIdLine({ ssn: "***-**-0000" }), "Tax ID unavailable");
  assert.equal(accountantIdLine({}), "Tax ID unavailable");
});

it("includes inactive owners by owner ID and statement year even when the active roster hides them", () => {
  const former = { _id: "jesse", name: "113-15 - JESSE", archived: true };
  const other = { ...former, _id: "matthew", name: "113-15 - MATTHEW" };
  const statements = new Set(["jesse"]);
  const payment = { date: "01/05/2027", timestamp: dateValue("01/05/2027"), amount: 4500,
    statementPeriod: "2026-12", pending: false, kind: "payout" as const };
  assert.ok(accountantOwnerIncluded(former, 2026, statements, []));
  assert.ok(!accountantOwnerIncluded(other, 2026, statements, []));
  assert.ok(accountantOwnerIncluded(other, 2026, statements, [payment]));
  assert.ok(accountantOwnerIncluded(other, 2026, statements, [{ ...payment, kind: "draft", statementPeriod: undefined }]));
  assert.ok(!accountantOwnerIncluded(other, 2027, statements, [payment]));
  assert.ok(!accountantOwnerIncluded(other, 2026, statements, [{ ...payment, pending: true }, { ...payment, returned: "NSF" }]));
  assert.ok(accountantOwnerIncluded({ ...other, archived: false }, 2026, statements, []));
  for (const name of ["Eran Maron", "120-14 - Lora Sullins", "All Properties"]) {
    assert.ok(!accountantOwnerIncluded({ ...former, name }, 2026, statements, [payment]));
  }
});

it("204-27 reconciles statements and ACH instructions to the July–October ledger and November–December plan", () => {
  const property = "NMB - 204-27N";
  const owner: OwnerLike = {
    _id: "mike", name: "204-27 - Mike", properties: [property], type: "payout", percent: 0.12,
    cleaningFee: 675, managementStartMonth: "2026-07",
    monthlyRecurringCharges: [{ month: 1, label: "Pest Control", amount: 45 }],
    dateRangeRecurringCharges: [
      { label: "Pest Control", amount: 45, startDate: "2026-07-01", endDate: "2026-11-30", schedule: "monthly" },
      { label: "Pool Cleaning", amount: 250, startDate: "2026-03-01", endDate: "2026-10-31", schedule: "annual" },
      { label: "Pool Cleaning", amount: 150, startDate: "2026-11-01", endDate: "2027-02-28", schedule: "annual" },
      { label: "Landscaping", amount: 90, startDate: "2026-04-01", endDate: "2026-10-31", schedule: "annual" }
    ]
  };
  const stays: NormalizedReservation[] = [];
  const expenses: import("@/lib/types").ExpenseLike[] = [];
  for (const [month, rent, repair, credit, expected] of [
    [7, 23640.84, 0, 45, 20418.94], [8, 11968, 85, 45, 10061.84],
    [9, 5532, 110, 45, 4373.16], [10, 0, 475, 145, -1435],
    [11, 1747.55, 0, 0, 1342.84], [12, 0, 0, 0, -195]
  ]) {
    const row = reservation(property, rent, "2026-" + String(month).padStart(2, "0") + "-12", month);
    if (rent) stays.push(row);
    if (month === 10) stays.push({ ...row, guestName: "Owner Stay", manualAmountDue: 675 });
    const base = { year: 2026, month, ownerId: "mike" };
    if (repair) expenses.push({ ...base, property, type: "Repair", amount: repair });
    if (credit) expenses.push({ ...base, property: "OWNER", type: "Credit", amount: -credit,
      notes: "Owner credit for verified 2026 net ACH overpayment" });
    const original = structuredClone(expenses);
    const report = buildOwnerReport(owner, stays, expenses, settings,
      { ...base, reportKey: "statement", calculationSource: "reports", lockedMonths: [] });
    assert.equal(report.summary.recurringCharges, month <= 10 ? 385 : 195);
    assert.equal(Number(Number(report.summary.ownerPayout).toFixed(2)), expected, "month " + month);
    const ach = buildSummaryReport([owner], new Map([["mike", stays]]), new Map([["mike", expenses]]),
      settings, { reportKey: "summary", summaryView: "ach", year: 2026, month });
    assert.deepEqual(ach.instructions?.map(line => [line.kind, line.amount]),
      [[expected < 0 ? "draft" : "payout", Math.round(Math.abs(expected) * 100)]]);
    assert.deepEqual(expenses, original);
  }
  const annual = buildOwnerReport(owner, stays, expenses, settings,
    { reportKey: "statement", year: 2026, calculationSource: "reports", lockedMonths: [] });
  assert.equal(Number(Number(annual.summary.ownerPayout).toFixed(2)), 34566.78);
});


it("checks Mike’s signed cents against processed ACH and ignores pending, returned and unrelated payments", () => {
  const draft = { kind: "draft" as const, statementPeriod: "2026-10", timestamp: 0, date: "", pending: false, amount: 143500 };
  assert.equal(checkMikeReconciliation(-1435, [draft], 10), undefined);
  assert.ok(checkMikeReconciliation(-1435.01, [draft], 10));
  assert.ok(checkMikeReconciliation(-1435, [{ ...draft, amount: 143501 }], 10));
  assert.ok(checkMikeReconciliation(4418.16, [], 9));
  assert.equal(checkMikeReconciliation(4373.16, [], 9), undefined);
  assert.equal(checkMikeReconciliation(1342.84, [draft, { ...draft, statementPeriod: "2026-11", pending: true },
    { ...draft, statementPeriod: "2026-11", returned: "returned" }], 11), undefined);
});

it("reconciles Eran's post-refund payout separately from capped cleaning and the ACH draft", () => {
  const owner: OwnerLike = { _id: "eran", name: "ERAN MARON", type: "draft", percent: 0.12, properties: ["NMB - 304B", "NMB - 400A"] };
  const rows = [
    { ...reservation("NMB - 304B", 1734.98, "2026-12-23", 0), manualAccommodation: undefined, cleaningFare: 500, airbnbResolutionCenter: -250 },
    { ...reservation("NMB - 400A", 1941.31, "2026-12-23", 1), manualAccommodation: 1341.31, manualPmc: 160.96, manualAmountDue: 660.96, cleaningFare: 600 },
    { ...reservation("NMB - 304B", 1500, "2026-12-29", 2), manualAccommodation: undefined, cleaningFare: 500,
      platform: "homeaway", source: "vrbo", channelCommission: 50, rowTaxTotal: 90, feeCreditCard: 10 }
  ];
  for (const calculationSource of ["reports", "portal"] as const) {
    const report = buildOwnerReport(owner, rows, [], settings, { reportKey: "statement", month: 12, year: 2026, calculationSource, lockedMonths: [] });
    close(report.summary.netAccommodation, 3526.29);
    close(report.summary.pmc, 423.1548);
    close(report.summary.draftDue, 1973.1548);
    const ach = buildSummaryReport([owner], new Map([["eran", rows]]), new Map(), settings,
      { reportKey: "summary", summaryView: "ach", year: 2026, month: 12, calculationSource });
    assert.equal(ach.instructions?.[0].amount, 197315);
    const copy = monthlyOwnerCopy(report.html, owner);
    assert.doesNotMatch(copy, /Reservation adjustments to accommodation|Draft adjustments/);
    assert.equal(copy.split("<dt>Charges</dt>").length - 1, 1);
    assert.match(copy, /Credit Card Processing Fees<\/dt>.*?Net Accommodation<\/dt>.*?<dt>Charges<\/dt>.*?Property Management Commission.*?Cleaning Charged to Owner.*?Draft Due/s);
    assert.match(copy, /Gross Payout<\/dt><dd>\$5,176.29.*Cleaning Deduction<\/dt><dd>-\$1,500.00.*Accommodation Taxes<\/dt><dd>-\$90.00.*Direct Booking Fees<\/dt><dd>-\$50.00.*Processing Fees<\/dt><dd>-\$10.00.*Net Accommodation<\/dt><dd>\$3,526.29.*Cleaning Charged to Owner<\/dt><dd>-\$1,500.00/s);
    assert.equal(checkStatementCopy(copy, report.summary, true, [], 2026, 12), undefined);
  }
});

it("uses Eran's cleaning agreement by check-in year for both the net and draft", () => {
  const owner: OwnerLike = { name: "ERAN MARON", type: "draft", percent: 0.12, properties: ["NMB - 304B"] };
  for (const [year, month, raw, charged, pmc] of [[2026, 1, 600, 500, 120], [2026, 12, 600, 500, 120], [2027, 1, 500, 600, 90]]) {
    const row = { ...reservation("NMB - 304B", 1500, year + "-" + String(month).padStart(2, "0") + "-01", 0),
      manualAccommodation: undefined, cleaningFare: raw };
    const report = buildOwnerReport(owner, [row], [], settings, { reportKey: "statement", year, month });
    if (month === 12 || year === 2027) {
      assert.doesNotMatch(report.html, /cap per stay/i);
      for (const label of ["Accommodation Taxes", "Vrbo / Direct Booking Fees", "Credit Card Processing Fees", "Owner Stay Cleaning"]) {
        assert.ok(report.html.includes(`<dt>${label}</dt><dd>-$0.00</dd>`));
      }
    }
    close(report.summary.cleaning, charged);
    close(report.summary.netAccommodation, 1500 - charged);
    close(report.summary.pmc, pmc);
    close(report.summary.draftDue, charged + pmc);
  }
});

it("combines Tuscan C activity and omits empty listings only on monthly recipient copies", () => {
  const owner: OwnerLike = { name: "ERAN MARON", type: "draft", percent: 0.12,
    properties: ["MB - Tuscan C", "NMB - 400ANEW", "NMB - 400B", "NMB - 304B"] };
  const rows = [
    { ...reservation("MB-TUS-CR", 1976.97, "2026-12-30", 1), cleaningFare: 500 },
    { ...reservation("NMB - 304B", 0, "2026-12-23", 2), guestName: "OWNER STAY", manualCleaningFare: 100 }
  ];
  const expenses = ["MB - Tuscan C", "NMB - 400B"].map((property, i) => ({
    ownerId: "eran", property, year: 2026, month: 12, type: "Service", amount: i ? 75 : 39.42, invoiceUrl: "https://example.org/invoice/" + i
  }));
  const report = buildOwnerReport(owner, rows, expenses, settings, { reportKey: "statement", year: 2026, month: 12 });
  assert.match(report.html, /<h2>NMB - 400ANEW<\/h2>/);
  const saved = layoutSavedMonthlyReport(prepareSharedReportHtml(report.html, "sample"), report.periodLabel);
  for (const html of [report.html, saved]) {
    const copy = monthlyOwnerCopy(html, owner);
    assert.doesNotMatch(copy, /400ANEW|MB-TUS-CR|No reservations found/);
    const sections = copy.match(/<section class="property-section">[\s\S]*?<\/section>/g) || [];
    assert.equal(sections.length, 3);
    const tuscan = sections.find(section => section.includes("<h2>MB - Tuscan C</h2>"))!;
    assert.match(tuscan, /T1[\s\S]*?\$1,476\.97[\s\S]*?\$39\.42[\s\S]*?example.org\/invoice\/0/);
    assert.match(copy, /<h2>NMB - 400B<\/h2>[\s\S]*?example.org\/invoice\/1/);
    assert.match(copy, /<h2>NMB - 304B<\/h2>[\s\S]*?Owner Stays/);
    assert.equal((copy.match(/example.org\/invoice/g) || []).length, 2);
    assert.equal(monthlyOwnerCopy(copy, owner), copy);
  }
});

it("distributes Eran's monthly PMC cents consistently across reservation and property rows", () => {
  const owner = { name: "ERAN MARON", type: "draft" as const, properties: ["MB - Tuscan C", "NMB - 304B"], percent: 0.12 };
  const rows = [1976.97, 1734.98].map((gross, i) => ({
    ...reservation(owner.properties[i], gross, "2026-12-23", i), cleaningFare: 500, manualAccommodation: undefined
  }));
  for (const order of [rows, [...rows].reverse()]) {
    const report = buildOwnerReport(owner, order, [], settings, { reportKey: "statement", year: 2026, month: 12 });
    close(report.summary.pmc, 325.434);
    close(report.summary.draftDue, 1325.434);
    const copy = monthlyOwnerCopy(report.html, owner);
    assert.doesNotMatch(copy, /rounding adjustment/i);
    assert.equal(copy.split("<td>$177.23").length - 1, 3);
    assert.equal(copy.split("<td>$148.20").length - 1, 3);
    assert.match(copy, /Draft Due<\/dt><dd>\$1,325\.43/);
  }
});

it("pays December arrivals on January 5 even with a January checkout, respecting explicit dates", () => {
  const owner: OwnerLike = { name: "Nicole", type: "payout", percent: 0.12, properties: ["1463"] };
  const stay = { ...reservation("1463", 3197.55, "2026-12-20", 1), checkOut: "2027-01-24" };
  const statement = (manualExpectedPayoutDate?: string) => buildOwnerReport(owner,
    [{ ...stay, manualExpectedPayoutDate }], [], settings, { reportKey: "statement", year: 2026, month: 12 });
  const december = statement();
  assert.match(december.html, /01-05-2027/);
  assert.doesNotMatch(december.html, /02-05-2027/);
  assert.match(statement("2027-01-08").html, /01-08-2027/);
});

it("keeps purchase details outside Eran's December breakdown and explains retired listings", () => {
  const owner = { name: "ERAN MARON", type: "draft" as const, properties: ["MB - Tuscan C", "NMB - 400ANEW"], percent: 0.12 };
  const expenses = [164.11, 139.08, 129.54].map(amount => ({
    ownerId: "eran", property: "OWNER", year: 2026, month: 12, type: "Purchase", vendor: "Amazon", notes: "Supplies", amount
  }));
  const copy = (year: number, month: number) => monthlyOwnerCopy(buildOwnerReport(owner,
    [reservation("NMB - 400A", 1941.31, "2026-12-03", 1)], expenses, settings, { reportKey: "statement", year, month }).html, owner);
  const december = copy(2026, 12);
  const table = december.split("December Property Breakdown")[1].split("</section>")[0];
  assert.equal(table.match(/Owner Level Charges/g)?.length, 1);
  assert.match(table, />\$432\.73<\/td><td[^>]*>\$432\.73/);
  assert.doesNotMatch(table, /-\$432\.73/);
  assert.doesNotMatch(table, /Amazon|Supplies|Purchase/);
  assert.match(table, /former Tuscan C and 400A listings are inactive.+January 5, 2027/);
  assert.equal(december.match(/Amazon/g)?.length, 3);
  assert.doesNotMatch(copy(2027, 1), /former Tuscan C|NMB - 400A</);
});

it("shows Eran's expenses as charges and credits as reductions in the breakdown", () => {
  const owner = { name: "Eran Maron", type: "draft" as const, properties: ["A", "B"], percent: 0.12 };
  const expenses = owner.properties.map((property, index) => ({
    ownerId: "eran", property, year: 2026, month: 12, type: "Service", amount: index ? -25 : 75
  }));
  const report = buildOwnerReport(owner, [], expenses, settings, { reportKey: "statement", year: 2026, month: 12 });
  const table = report.html.split("December Property Breakdown")[1].split("</section>")[0];
  for (const amount of ["$75.00", "-$25.00", "$50.00"]) {
    assert.ok(table.includes(`<td>${amount}</td><td>${amount}</td>`), amount);
  }
  close(report.summary.draftDue, 50);
});

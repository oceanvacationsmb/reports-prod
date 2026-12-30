import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { read, utils, write } from "xlsx";
import { PDFDocument } from "pdf-lib";
import { buildScPlan, checksum, refreshScPlanLocations, scReadiness, scReviewPdf, scWorkbook, SC_HEADERS, validateLocations, type ScLocation } from "./sc-online";
import type { PropertyTaxReport } from "../reporting/report-taxes";

const location: ScLocation = { property: "120-14", street1: "120B 14th Ave South", street2: "", unitType: "", unit: "", city: "Surfside Beach", zip: "29575", municipalityCode: "2883", amount: 125.24 };
const report: PropertyTaxReport = { periodLabel: "December 2026", amountToReport: 125.24, totalTax: 10, properties: 1, reservationsUsed: 1,
  groups: [{ destination: "SC, SSB, HORRY", amountToReport: 125.24, totalTax: 10, rows: [{ property: "120-14", address: "120B 14th Ave South, Surfside Beach SC 29575", amountToReport: 125.24, totalTax: 10 }] }] };

describe("SC online filing preparation", () => {
  it("refreshes a previously unconfirmed county from saved settings without changing sales or period", () => {
    const old = buildScPlan(report, 12, 2026, [{ name: "120-14", reportAddress: report.groups[0].rows[0].address, municipalityCode: "" }]);
    const properties = [{ name: "120-14", reportAddress: report.groups[0].rows[0].address, municipalityCode: "1022" }];
    const refreshed = refreshScPlanLocations(old, properties);
    assert.equal(refreshed.changed, true);
    assert.equal(refreshed.plan.locations[0].municipalityCode, "1022");
    assert.deepEqual(refreshed.plan.blockers, []);
    assert.equal(refreshed.plan.reportAmount, old.reportAmount);
    assert.equal(refreshed.plan.locations[0].amount, old.locations[0].amount);
    assert.equal(refreshed.plan.periodLabel, old.periodLabel);
    assert.equal(old.locations[0].municipalityCode, "");
    assert.equal(refreshScPlanLocations(refreshed.plan, properties).changed, false);
  });
  it("does not silently approve a location whose master property was removed", () => {
    const refreshed = refreshScPlanLocations(buildScPlan(report, 12, 2026), []);
    assert.match(refreshed.plan.blockers.join(" "), /missing from Tax Settings/);
    assert.equal(scReadiness(refreshed.plan, true).status, "draft");
  });
  it("uses permanent tax settings over stale report addresses and group defaults", () => {
    const plan = buildScPlan(report, 12, 2026, [{ name: "120-14", street: "10 Example Road", street2: "Building B", unitType: "UNIT", unit: "6", city: "Sample City", state: "SC", postalCode: "29575", municipalityCode: "1026" }]);
    assert.equal(plan.locations[0].street1, "10 Example Road");
    assert.equal(plan.locations[0].street2, "Building B");
    assert.equal(plan.locations[0].unit, "6");
    assert.equal(plan.locations[0].municipalityCode, "1026");
    assert.equal(plan.reportAmount, report.amountToReport);
    assert.deepEqual(plan.blockers, []);
  });
  it("blocks missing permanent codes rather than guessing from the report group", () => {
    const plan = buildScPlan(report, 12, 2026, [{ name: "120-14", reportAddress: report.groups[0].rows[0].address, municipalityCode: "" }]);
    assert.match(plan.blockers.join(" "), /ST-604/);
  });
  it("uses report values, period and verified Surfside code without filing", () => {
    const plan = buildScPlan(report, 12, 2026);
    assert.deepEqual(plan.locations, [location]); assert.deepEqual(plan.blockers, []);
    assert.equal(scReadiness(plan, false).status, "draft");
    assert.equal(scReadiness(plan, true).status, "ready_for_supervised_test");
  });
  it("does not guess unknown jurisdiction codes or missing addresses", () => {
    const plan = buildScPlan({ ...report, groups: [{ ...report.groups[0], destination: "Unassigned", rows: [{ ...report.groups[0].rows[0], address: "" }] }] }, 12, 2026);
    assert.equal(plan.locations[0].municipalityCode, ""); assert.equal(plan.blockers.length, 2);
    assert.equal(scReadiness(plan, true).status, "draft");
  });
  it("keeps zero-sales locations in the full location list", () => {
    const plan = buildScPlan({ ...report, amountToReport: 0, groups: [{ ...report.groups[0], amountToReport: 0, rows: [{ ...report.groups[0].rows[0], amountToReport: 0 }] }] }, 12, 2026);
    assert.equal(plan.locations.length, 1); assert.equal(plan.locations[0].amount, 0); assert.deepEqual(plan.blockers, []);
  });
  it("rejects duplicates, nonfinite amounts and a mismatch in totals", () => {
    assert.match(validateLocations([location, location], 125.24).join(" "), /duplicate.*reconcile/);
    assert.match(validateLocations([{ ...location, amount: NaN }], 125.24).join(" "), /invalid sales/);
    assert.equal(validateLocations([], 0).length, 1);
    assert.match(validateLocations([{ ...location, municipalityCode: "2999" }], 125.24).join(" "), /ST-604/);
  });
  it("creates genuine XLS with exact official headers and numeric sales", async () => {
    const template = await readFile("assets/sc/LocationsTemplate.xls"), before = checksum(template);
    const bytes = scWorkbook(template, [location, { ...location, property: "second", amount: 0 }]);
    assert.equal(bytes.subarray(0, 8).toString("hex"), "d0cf11e0a1b11ae1");
    const book = read(bytes, { type: "buffer" }); assert.deepEqual(book.SheetNames, ["Sheet1"]);
    const rows = utils.sheet_to_json(book.Sheets.Sheet1, { header: 1, defval: "" });
    assert.deepEqual(rows[0], SC_HEADERS);
    assert.deepEqual(rows[1], [location.street1, "", "", "", location.city, location.zip, "2883", 125.24]);
    assert.equal(book.Sheets.Sheet1.H2.t, "n"); assert.equal(book.Sheets.Sheet1.H3.v, 0);
    assert.equal(checksum(template), before);
  });
  it("stops if official template columns or blank-sheet shape change", () => {
    const book = utils.book_new(); utils.book_append_sheet(book, utils.aoa_to_sheet([["wrong header"]]), "Sheet1");
    assert.throws(() => scWorkbook(Buffer.from(write(book, { type: "buffer", bookType: "biff8" })), [location]), /columns changed/);
    book.Sheets.Sheet1 = utils.aoa_to_sheet([SC_HEADERS, ["previous tax data"]]);
    assert.throws(() => scWorkbook(Buffer.from(write(book, { type: "buffer", bookType: "biff8" })), [location]), /blank official/);
  });
  it("exports physical unit details in the official Unit columns, not in Street 1", async () => {
    const template = await readFile("assets/sc/LocationsTemplate.xls");
    const bytes = scWorkbook(template, [{ ...location, street1: "4765 Wild Iris Drive, Unit #205", unit: "", unitType: "" }]);
    const rows = utils.sheet_to_json(read(bytes, { type: "buffer" }).Sheets.Sheet1, { header: 1, defval: "" }) as unknown[][];
    assert.deepEqual(rows[1].slice(0, 4), ["4765 Wild Iris Drive", "", "UNIT", "205"]);
    assert.equal(rows[0].includes("Property"), false);
    assert.equal(rows[1].includes("120-14"), false);
  });
  it("generates a real review PDF and paginates larger property lists", async () => {
    const plan = buildScPlan(report, 12, 2026);
    const bytes = await scReviewPdf({ ...plan, locations: Array.from({ length: 60 }, (_, i) => ({ ...location, property: `Property ${i}` })) });
    assert.equal(bytes.subarray(0, 5).toString(), "%PDF-"); assert.ok((await PDFDocument.load(bytes)).getPageCount() > 1);
  });
});

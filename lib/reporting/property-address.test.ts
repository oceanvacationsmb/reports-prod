import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildOwnerReport, layoutSavedStatement } from "@/lib/reporting/reports";
import { localityLine, postalAddressFromProperty, singleLineAddress, streetAndUnit, synchronizedAddressFields } from "@/lib/reporting/property-address";
import type { AppSettings, NormalizedReservation, OwnerLike } from "@/lib/types";

describe("stored property address", () => {
  it("updates stored address parts together without changing other property settings", () => {
    const update = synchronizedAddressFields({ reportAddress: "3104 North Ocean Boulevard, Unit 1, North Myrtle Beach, SC 29582", street: "3104 S. Ocean Blvd, Unit 1", postalCode: "29575", taxFlags: { SC: true, NMB: true }, cleaningCost: 275 });
    assert.equal(update.street, "3104 North Ocean Boulevard, Unit 1"); assert.equal(update.postalCode, "29582");
    assert.deepEqual(update.taxFlags, { SC: true, NMB: true }); assert.equal(update.cleaningCost, 275);
    assert.deepEqual(synchronizedAddressFields({ cleaningCost: 100 } as { reportAddress?: string; cleaningCost: number }), { cleaningCost: 100 });
    assert.deepEqual(synchronizedAddressFields({ reportAddress: "" }), { reportAddress: "" });
  });
  it("separates physical units without interpreting property nicknames as addresses", () => {
    for (const [value, street, unit] of [
      ["209 75th Avenue North, Unit #5112", "209 75th Avenue North", "5112"],
      ["2000 South Ocean Boulevard Unit V106", "2000 South Ocean Boulevard", "V106"],
      ["4765 Wild Iris Drive Unit 205", "4765 Wild Iris Drive", "205"],
      ["204 Double Eagle Drive, Unit #D2", "204 Double Eagle Drive", "D2"],
      ["3104 North Ocean Boulevard, Unit 1", "3104 North Ocean Boulevard", "1"]
    ]) assert.deepEqual(streetAndUnit(value), { street, unitType: "UNIT", unit });
    assert.deepEqual(streetAndUnit("120B 14th Ave South"), { street: "120B 14th Ave South", unitType: "", unit: "" });
    assert.deepEqual(streetAndUnit("113B 13th Avenue North"), { street: "113B 13th Avenue North", unitType: "", unit: "" });
  });
  it("separates the owner mailing address from the rental address", () => {
    const owner: OwnerLike = {
      _id: "owner", name: "Cottage Owner", type: "payout", percent: 0.1, properties: ["Cottage"],
      w9LegalName: "Sample Owner", w9BusinessName: "Sample LLC",
      mailingAddress: "PO Box 321\nOwner City, SC 29501"
    };
    const settings: AppSettings = { guestyCacheTtlMinutes: 30, defaultCleaningCaps: [] };
    const properties = [{ name: "Cottage", reportAddress: "10 Sample Street, Sample City, SC 29500" }];
    const request = { reportKey: "statement" as const, month: 6, year: 2026,
      annualOwnerTaxId: { type: "EIN" as const, value: "00-0000000" } };
    const report = buildOwnerReport(owner, [], [], settings, request, properties);
    const header = report.html.split("</header>")[0];
    assert.match(header, /Sample Owner[\s\S]*DBA Sample LLC[\s\S]*PO Box 321<br>Owner City, SC 29501/);
    assert.doesNotMatch(header, /Property Address|10 Sample Street/);
    assert.match(report.html, /<h2>Cottage<\/h2>[\s\S]*?<p class="property-address">10 Sample Street/);
    const snapshot = '<article class="report-document"><header class="report-hero"><h1>Statement</h1><div>Old property address</div></header><p>Saved payout $99.00</p></article>';
    const portal = layoutSavedStatement(snapshot, 6, undefined, "", report.html);
    assert.match(portal, /PO Box 321[\s\S]*Saved payout \$99\.00/);
    assert.doesNotMatch(portal, /Old property address/);
    const old = report.html.replace("<strong>Sample Owner</strong>", '<strong>Sample Owner</strong><div class="payout-property-details"><div><div><strong>Property ID:</strong> Cottage</div><div><strong>Property Address:</strong><br>10 Sample Street</div></div></div>')
      .replace('<p class="property-address">10 Sample Street, Sample City, SC 29500</p>', "");
    const saved = layoutSavedStatement(old, 6);
    assert.doesNotMatch(saved.split("</header>")[0], /10 Sample Street/);
    assert.match(saved, /<h2>Cottage<\/h2><p class="property-address">10 Sample Street/);
    const annual = buildOwnerReport(owner, [], [], settings, { reportKey: "1099", year: 2026, current1099: true }, properties);
    assert.match(annual.html.split("</header>")[0], /PO Box 321/);
    assert.doesNotMatch(annual.html.split("</header>")[0], /10 Sample Street/);
    assert.match(annual.html, /Property Breakdown[\s\S]*?10 Sample Street[\s\S]*?Total<\/th>/);
    assert.match(annual.html, /annual-property-address">10 Sample Street/);
    assert.doesNotMatch(header, /\b(?:EIN|SSN)\b|00-0000000/);
    const withoutDba = buildOwnerReport({ ...owner, w9BusinessName: "" }, [], [], settings, request, properties);
    assert.doesNotMatch(withoutDba.html.split("</header>")[0], /\bDBA\b/);
  });

  it("reads street, city, state, and ZIP from separate fields", () => {
    const address = postalAddressFromProperty({
      street: "10 Sample Street",
      city: "Sample City",
      state: "sc",
      postalCode: "29500",
      reportAddress: "Other Place"
    });
    assert.equal(address.street, "10 Sample Street");
    assert.equal(localityLine(address), "Sample City, sc 29500");
    assert.equal(singleLineAddress(address), "10 Sample Street, Sample City, sc 29500");
  });

  it("splits a single stored report address", () => {
    const address = postalAddressFromProperty({ reportAddress: "10 Sample Street, Sample City, SC 29500" });
    assert.deepEqual(address, { street: "10 Sample Street", city: "Sample City", state: "SC", postalCode: "29500" });
  });

  it("keeps the city, state, and ZIP together in the printed property address", () => {
    const owner: OwnerLike = { name: "Sample Owner", type: "draft", percent: 0.1, properties: ["Sample Unit"] };
    const report = buildOwnerReport(owner, [], [], { guestyCacheTtlMinutes: 30, defaultCleaningCaps: [] },
      { reportKey: "gri", property: "Sample Unit", year: 2027 },
      [{ name: "Sample Unit", street: "10 Sample Street", city: "Sample City", state: "SC", postalCode: "29500" }]);
    assert.match(report.html, /Property address<\/dt><dd>10 Sample Street, <span class="gri-address-locality">Sample&#160;City,&#160;SC&#160;29500<\/span>/);
  });

  it("shows the stored parts on the GRI report", () => {
    const settings: AppSettings = { guestyCacheTtlMinutes: 30, defaultCleaningCaps: [] };
    const owner: OwnerLike = { _id: "owner", name: "Sample Owner", type: "payout", percent: 0.1, properties: ["Cottage"] };
    const stay: NormalizedReservation = {
      id: "stay",
      property: "Cottage",
      guestName: "Guest",
      checkIn: "2026-06-01",
      checkOut: "2026-06-04",
      nights: 3,
      source: "airbnb",
      platform: "airbnb",
      confirmationCode: "ABC",
      status: "confirmed",
      totalPayout: 100,
      accommodationFare: 100,
      cleaningFare: 0,
      markup: 0,
      channelCommission: 0,
      preCancellationHostPayout: 0,
      feeCreditCard: 0,
      lengthOfStayDiscount: 0,
      airbnbResolutionCenter: 0,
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
    const report = buildOwnerReport(owner, [stay], [], settings, { reportKey: "gri", property: "Cottage", year: 2026 }, [{
      name: "Cottage",
      street: "10 Sample Street",
      street2: "Building A",
      unitType: "UNIT",
      unit: "3",
      city: "Sample City",
      state: "SC",
      postalCode: "29500"
    }]);
    assert.match(report.html, /gri-street">10 Sample Street, Building A, UNIT 3/);
    assert.match(report.html, /gri-locality">Sample City, SC 29500/);
    assert.equal(report.html.includes("gri-address-hint"), false);
  });
});

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildOwnerReport, layoutSavedStatement } from "@/lib/reporting/reports";
import { localityLine, postalAddressFromProperty, singleLineAddress } from "@/lib/reporting/property-address";
import type { AppSettings, NormalizedReservation, OwnerLike } from "@/lib/types";

describe("stored property address", () => {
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
      city: "Sample City",
      state: "SC",
      postalCode: "29500"
    }]);
    assert.match(report.html, /gri-street">10 Sample Street/);
    assert.match(report.html, /gri-locality">Sample City, SC 29500/);
    assert.equal(report.html.includes("gri-address-hint"), false);
  });
});

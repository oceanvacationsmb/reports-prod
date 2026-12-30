import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { z } from "zod";
import { assertSavedTaxLocation, codeFromTaxFlags, missingPropertyNames, propertyLocationFields, propertyLocationUpdate, propertyTaxLocation } from "./property-tax-settings";
import { ensurePropertyTaxSettings } from "./ensure-property-tax-settings";
import { Owner, Property } from "./models";
import { postalAddressFromProperty } from "./reporting/property-address";

describe("server property tax settings", () => {
  it("does not report success when a selected county code was not persisted", () => {
    assert.throws(() => assertSavedTaxLocation({ municipalityCode: "1022" }, { name: "Example", municipalityCode: "" }), /did not save.*municipalityCode/);
    assert.doesNotThrow(() => assertSavedTaxLocation({ municipalityCode: "1022" }, { name: "Example", municipalityCode: "1022" }));
    assert.ok(Property.schema.path("municipalityCode"));
  });
  const property = { name: "EXAMPLE - 1", reportAddress: "10 Example Road, Unit 4, Sample City, SC 29575", taxFlags: { SC: true, SSB: true, HC: true } };
  it("reads legacy addresses and physical units without using the internal name", () => {
    const location = propertyTaxLocation(property);
    assert.equal(location.street, "10 Example Road");
    assert.equal(location.unit, "4"); assert.equal(location.unitType, "UNIT");
    assert.equal(location.municipalityCode, "2883");
    assert.equal(propertyTaxLocation({ name: "UNIT-987", street: "10 Example Road" }).unit, "");
  });
  it("preserves explicit code choices, including an unconfirmed blank", () => {
    assert.equal(propertyTaxLocation({ ...property, municipalityCode: "1026" }).municipalityCode, "1026");
    assert.equal(propertyTaxLocation({ ...property, municipalityCode: "" }).municipalityCode, "");
    assert.equal(codeFromTaxFlags({ SC: true, MB: true, NMB: true, HC: true }), "");
    assert.equal(codeFromTaxFlags({ SC: true, HC: true, GTC: true }), "");
  });
  it("formats a structured save and ignores a stale display address", () => {
    const saved = propertyLocationUpdate({ street: "11 Example Road", street2: "Building B", unitType: "UNIT", unit: "6", city: "Sample City", state: "SC", postalCode: "29575", reportAddress: "old" });
    assert.equal(saved.reportAddress, "11 Example Road, Building B, UNIT 6, Sample City, SC 29575");
    assert.equal(saved.street, "11 Example Road");
    assert.equal(postalAddressFromProperty(saved).street, "11 Example Road, Building B, UNIT 6");
  });
  it("keeps existing address details when only the physical unit is patched", () => {
    const saved = propertyLocationUpdate({ unit: "8" }, property);
    assert.equal(saved.reportAddress, "10 Example Road, UNIT 8, Sample City, SC 29575");
    assert.equal(saved.street, "10 Example Road");
  });
  it("supports legacy full-address updates and unrelated patches without data loss", () => {
    const saved = propertyLocationUpdate({ reportAddress: "12 Example Road, Unit 7, Sample City SC 29575" });
    assert.equal(saved.street, "12 Example Road"); assert.equal(saved.unit, "7");
    assert.deepEqual(propertyLocationUpdate({ taxFlags: { SC: true } }, property), { taxFlags: { SC: true } });
  });
  it("creates only missing assigned-property names, even without stays", () => {
    assert.deepEqual(missingPropertyNames(["EXAMPLE - 1", "example1", "EXAMPLE - 2", "example2", ""], [property]), ["EXAMPLE - 2"]);
  });
  it("rejects unsupported municipality codes and unit types", () => {
    const schema = z.object(propertyLocationFields);
    assert.equal(schema.safeParse({ municipalityCode: "9999" }).success, false);
    assert.equal(schema.safeParse({ municipalityCode: "2883", unitType: "UNIT", unit: "6" }).success, true);
    assert.equal(schema.safeParse({ unitType: "internal-property-id" }).success, false);
  });
  it("backfills and creates server records without replacing saved settings, and is idempotent", async context => {
    const records: Array<Record<string, any>> = [{ ...property, _id: "existing", cleaningCost: 125 },
      { name: "EXAMPLE - 3", _id: "confirmed", street2: "", unitType: "", unit: "", municipalityCode: "1026", taxFlags: { SC: true, SSB: true, HC: true } }];
    let writes = 0;
    context.mock.method(Property, "find", () => ({ lean: async () => structuredClone(records) }));
    context.mock.method(Owner, "find", () => ({ select: () => ({ lean: async () => [{ properties: ["EXAMPLE - 1", "example1", "EXAMPLE - 2"] }] }) }));
    context.mock.method(Property, "bulkWrite", async (operations: any[]) => {
      writes++;
      for (const { updateOne: op } of operations) {
        if (op.upsert) {
          if (!records.some(record => record.name === op.filter.name)) records.push({ _id: "new", ...op.update.$setOnInsert });
        } else {
          const record = records.find(record => record._id === op.filter._id);
          const key = Object.keys(op.update.$set)[0];
          assert.deepEqual(op.filter[key], { $exists: false });
          if (record && record[key] === undefined) Object.assign(record, op.update.$set);
        }
      }
    });
    await ensurePropertyTaxSettings();
    assert.equal(records.length, 3);
    assert.equal(records[0].unit, "4"); assert.equal(records[0].municipalityCode, "2883");
    assert.equal(records[0].reportAddress, property.reportAddress); assert.equal(records[0].cleaningCost, 125);
    assert.equal(records[1].municipalityCode, "1026");
    assert.deepEqual(records[2].taxFlags, {});
    await ensurePropertyTaxSettings();
    const before = writes;
    await ensurePropertyTaxSettings();
    assert.equal(writes, before);
  });
});

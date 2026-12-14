import assert from "node:assert/strict";
import { test } from "node:test";
import { NextRequest } from "next/server";
import { proxy } from "./proxy";
import { Owner } from "./lib/models";

test("archive blocks changes but permits reports and login", () => {
  for (const path of ["expenses", "owners", "invoices/upload", "locked-statements", "tax-history", "reports/save", "settings"]) {
    for (const method of ["POST","DELETE","PUT","PATCH"]) {
      assert.equal(proxy(new NextRequest("https://example.org/api/" + path, { method })).status, 403);
    }
  }
  for (const path of ["reports", "auth/login", "auth/logout"]) {
    assert.equal(proxy(new NextRequest("https://example.org/api/" + path, { method:"POST" })).status, 200);
  }
  assert.equal(proxy(new NextRequest("https://example.org/api/owners")).status, 200);
});

test("archive rejects model writes before any database connection", async () => {
  for (const operation of [
    () => Owner.updateOne({}, {name:"test"}).exec(),
    () => Owner.deleteMany({}).exec(),
    () => Owner.findOneAndUpdate({}, {name:"test"}).exec(),
    () => Owner.bulkWrite([]),
    () => Owner.insertMany([]),
    () => new Owner().save({validateBeforeSave:false}),
    () => Owner.aggregate([{ $out:"test" }]).exec()
  ]) await assert.rejects(operation(), /V1 is read-only/);
});

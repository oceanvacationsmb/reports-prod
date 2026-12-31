import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { normalizeReservation } from "./reporting/normalize";
import { preserveReservationRows, reservationArchiveRecords, type ReservationArchiveRecord, type ReservationArchiveSink } from "./reservation-archive";

describe("durable reservation preservation", () => {
  const row = normalizeReservation({ _id: "booking1", "listing.nickname": "NMB - 400A", checkIn: "2026-12-23", checkOut: "2026-12-27", totalPayout: 1000, confirmationCode: "EXAMPLE", status: "confirmed" });
  it("retains the source data without mutating it or conflating old/new listing names", () => {
    const old = reservationArchiveRecords("owner1", [row], new Date("2026-12-30"), "guesty-live")[0];
    const next = reservationArchiveRecords("owner1", [{ ...row, id: "booking2", property: "NMB - 400ANEW" }], new Date("2026-12-30"), "guesty-live")[0];
    assert.equal(old.snapshot.payload.totalPayout, 1000);
    assert.equal(old.snapshot.payload.raw["listing.nickname"], "NMB - 400A");
    assert.notEqual(old._id, next._id); assert.notEqual(old.snapshot.payload, row);
  });
  it("uses independent owner identities and retains changed financial revisions", () => {
    const one = reservationArchiveRecords("owner1", [row], new Date(), "guesty-live")[0];
    const two = reservationArchiveRecords("owner2", [row], new Date(), "guesty-live")[0];
    const edited = reservationArchiveRecords("owner1", [{ ...row, totalPayout: 1200 }], new Date(), "guesty-live")[0];
    assert.notEqual(one._id, two._id); assert.equal(one._id, edited._id); assert.notEqual(one.snapshot.hash, edited.snapshot.hash);
  });
  it("never uses an unstable row index to overwrite an unrelated booking", () => {
    const one = reservationArchiveRecords("owner1", [{ ...row, id: "row-0", confirmationCode: "" }], new Date(), "guesty-live")[0];
    const two = reservationArchiveRecords("owner1", [{ ...row, id: "row-0", confirmationCode: "", guestName: "Another guest" }], new Date(), "guesty-live")[0];
    assert.match(one.reservationId, /^unidentified:/); assert.notEqual(one._id, two._id);
  });
  it("rejects missing ownership and invalid observation dates", () => {
    assert.throws(() => reservationArchiveRecords("", [row], new Date(), "guesty-live"), /owner/);
    assert.throws(() => reservationArchiveRecords("owner1", [row], new Date("invalid"), "guesty-live"), /valid observation/);
  });
  it("saves snapshots independently of a short-lived cache and surfaces write failures", async () => {
    const retained: ReservationArchiveRecord[] = [];
    const sink: ReservationArchiveSink = { async save(records) { retained.push(...records); } };
    await preserveReservationRows("owner1", [row], new Date("2026-12-30"), "guesty-live", sink);
    await preserveReservationRows("owner1", [], new Date("2026-12-31"), "guesty-live", sink);
    assert.equal(retained.length, 1); assert.equal(retained[0].snapshot.payload.id, "booking1");
    assert.equal("expiresAt" in retained[0], false);
    await assert.rejects(preserveReservationRows("owner1", [row], new Date(), "guesty-live", { async save() { throw new Error("Write failed"); } }), /Write failed/);
  });
});

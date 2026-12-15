import assert from "node:assert/strict";
import { it } from "node:test";
import { ownerPropertyLinks } from "./property-links";

const user = { role: "owner", ownerId: "gho" } as const;
const portal = {
  owner: { id: "gho", name: "GHO Revocable Trust" },
  calendarProperties: ["MB - 2000", "MB - 209/5112", "MB - 209/5113", "MB - 4765", "MB - 7500", "GCSSB - 204-2D"]
    .map(name => ({ name }))
};

it("restricts the pilot to GHO's own session and assigned units", () => {
  for (const role of ["admin", "staff"] as const)
    assert.deepEqual(ownerPropertyLinks({ ...user, role }, portal), []);
  assert.deepEqual(ownerPropertyLinks({ ...user, ownerId: "other" }, portal), []);
  assert.deepEqual(ownerPropertyLinks(user, { ...portal, owner: { id: "gho", name: "Other" } }), []);
  assert.deepEqual(ownerPropertyLinks(user, { ...portal, calendarProperties: [] }), []);
  const subset = ownerPropertyLinks(user, { ...portal, calendarProperties: [{ name: "209/5112" }, { name: "NMB - 2000" }] });
  assert.equal(subset.length, 1);
  assert.match(subset[0].title, /5112/);
});

it("includes verified direct listings, separate Google pages and optional scores", () => {
  const properties = ownerPropertyLinks(user, portal);
  assert.deepEqual(properties.map(p => p.title).sort(), ["2000", "204-2D", "4765", "5112", "5113", "7500"]);
  const hosts = ["www.airbnb.com", "www.vrbo.com", "www.expedia.com", "www.google.com", "oceanvacationsmb.guestybookings.com"];
  for (const property of properties) {
    const expected = [...hosts];
    if (property.title === "5113") expected.push("www.google.com");
    expected.push("www.travelocity.com");
    if (["2000", "4765", "7500"].includes(property.title)) expected.push("www.bluepillow.com");
    if (["2000", "4765"].includes(property.title)) expected.push("www.vio.com");
    assert.deepEqual(property.links.map(link => new URL(link.url).hostname), expected);
    assert.deepEqual(property.links.find(link => link.channel === "Travelocity")?.score, property.links[2].score);
    assert.ok(property.links.slice(0, 4).every(link => link.score));
    assert.equal(property.links[4].score, undefined);
    assert.ok(!("more" in property));
  }
  const links = properties.flatMap(item => item.links);
  assert.ok(links.every(link => !link.url.includes("begin=")));
  assert.equal(new Set(links.map(item => item.url)).size, links.length);
  assert.equal(links.filter(item => item.url.startsWith("https://www.google.com/travel/hotels/entity/")).length, 7);
  assert.equal(links.find(item => item.channel === "Google · Direct booking")?.score, undefined);
  assert.ok(links.every(item => item.url.startsWith("https://")));
});

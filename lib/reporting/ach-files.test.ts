import assert from "node:assert/strict";
import { it } from "node:test";
import { bankFile, parseRecipients, recipientTemplate } from "./ach-files";
import type { Review } from "./ach-records";

const draft = { ownerId: "1", name: "Example, LLC", account: "A", amount: 12345, kind: "draft" } as const;
const payout = { ...draft, account: "B", kind: "payout", amount: 7 } as const;
const review: Review = { year: 2027, month: 1, today: "2027-01-31", lines: [draft, payout] };
const filled = recipientTemplate(review.lines)
  .replace("A,,,,,", 'A,"Example, LLC",001,000123,Checking,021000021')
  .replace("B,,,,,", "B,Example,002,000456,Savings,021000021");
const recipients = parseRecipients(filled);

it("preserves split accounts, leading zeros, names and cents in separate draft and payout files", () => {
  assert.equal(bankFile(review, [draft], recipients, "draft", ",", false),
    '"Example, LLC",001,000123,Checking,021000021,DR,123.45\r\n');
  assert.match(bankFile(review, [payout], recipients, "payout", "\t", true),
    /^Recipient Name\tID Number.*\r\nExample\t002\t000456\tSavings\t021000021\tCR\t0\.07\r\n$/);
  assert.throws(() => bankFile(review, [draft, payout], recipients, "draft", ",", false));
});
it("blocks stale, held, repeated or missing recipients", () => {
  for (const change of [{ amount: 777 }, { status: "Recorded" }, { exportHold: "Pending" }, { name: "Other" }]) {
    assert.throws(() => bankFile({ ...review, lines: [{ ...draft, ...change }] }, [draft], recipients, "draft", ",", false));
  }
  assert.throws(() => bankFile(review, [draft, draft], recipients, "draft", ",", false));
  assert.throws(() => bankFile(review, [draft], new Map(), "draft", ",", false));
});
it("rejects invalid routing, duplicate owner keys and unsafe spreadsheet cells", () => {
  for (const invalid of ["021000022", "21000021", "000000000"]) {
    assert.throws(() => parseRecipients(filled.replace("021000021", invalid)));
  }
  assert.throws(() => parseRecipients(filled.replace("1:B", "1:A")));
  assert.throws(() => parseRecipients(filled.replace("001,", "=123,")));
});

it("prepares a simulated $100 draft for 214 without changing payment history", () => {
  const testLine = { ...draft, ownerId: "test-214", account: "", name: "214 TEST ONLY", amount: 10000 };
  const testReview = { ...review, lines: [testLine], history: [] };
  const file = recipientTemplate([testLine]).replace(",,,,,\r\n", ",214 TEST ONLY,214,000000001,Checking,000000013\r\n");
  const output = bankFile(testReview, [testLine], parseRecipients(file), "draft", ",", true);
  assert.equal(output.split("\r\n")[1], "214 TEST ONLY,214,000000001,Checking,000000013,DR,100.00");
  assert.deepEqual(testReview.history, []);
});

import { PDFDocument } from "pdf-lib";
import { combineCloseout, readCloseoutPdf } from "./closeout-pdf";

import { accountantEmail, annualDestination, greetOwner, testEmail } from "./report-email";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ownerRequestMime, statementSender } from "@/lib/gmail-statement-delivery";
import { overlapsStay, validStayDate } from "@/lib/owner-request-dates";
import { ownerPortalProperties } from "@/lib/reporting/report-options";
import {
  batchConfirmCopy,
  batchRecipients,
  gmailComposeUrl,
  batchResultTitle,
  ownerBatchPrintDocument,
  statementEmailDraft
} from "@/lib/owner-batch";

describe("owner portal requests", () => {
  it("blocks reserved nights and allows checkout on the next booking's check-in date", () => {
    const booked = [{ checkIn: "2026-12-29", checkOut: "2027-01-03" }];
    assert.equal(overlapsStay({ checkIn: "2026-12-27", checkOut: "2026-12-29" }, booked), false);
    assert.equal(overlapsStay({ checkIn: "2026-12-27", checkOut: "2026-12-30" }, booked), true);
    assert.equal(overlapsStay({ checkIn: "2027-01-03", checkOut: "2027-01-04" }, booked), false);
    assert.equal(validStayDate("2026-02-29"), false);
  });

  it("offers only assigned listings and preserves SSK's named units", () => {
    assert.deepEqual(ownerPortalProperties({ name: "Example", properties: ["GC - 1463"] }), ["GC - 1463"]);
    assert.deepEqual(ownerPortalProperties({ name: "SSK G REALTY LLC" }), ["NMB - 1501", "NMB - 1704", "NMB - 1705"]);
  });

  it("uses the company inbox and keeps message text out of the mail headers", () => {
    const mime = ownerRequestMime({ subject: "Owner Stay Request from Example\nBcc: unsafe@example.com",
      message: "Test booking dates", replyTo: "owner@example.com" });
    const [headers, body] = mime.split("\r\n\r\n");
    assert.deepEqual(headers.split("\r\n").filter((line) => /^(to|cc|bcc):/i.test(line)), [`To: ${statementSender}`]);
    assert.match(headers, /Reply-To: owner@example\.com/);
    assert.equal(Buffer.from(body, "base64").toString(), "Test booking dates");
  });
});

describe("owner batch", () => {
  const owners = [
    { _id: "all", name: "ALL PROPERTIES", email: "" },
    { _id: "nicole", name: "1463 - CASEY", email: "casey.harbor@example.com" },
    { _id: "blank", name: "MARON INVESTMENTS LLC", email: "  " },
    { _id: "jeff", name: "827B - Jeff", email: "jeff@example.com" }
  ];

  it("previews every real owner and leaves out anyone without an email", () => {
    const recipients = batchRecipients(owners);
    assert.deepEqual(
      recipients.map((recipient) => [recipient.name, recipient.included]),
      [
        ["1463 - CASEY", true],
        ["827B - Jeff", true],
        ["MARON INVESTMENTS LLC", false]
      ]
    );
    assert.equal(recipients.some((recipient) => recipient.name === "ALL PROPERTIES"), false);
    const copy = batchConfirmCopy("October", recipients);
    assert.equal(copy.confirmButton, "Lock 2 statements and open Gmail");
    assert.match(copy.confirmDetail, /Locking cannot be undone/);
    assert.match(copy.confirmDetail, /Nothing is sent until you press Send in Gmail/);
  });

  it("builds one Gmail draft per locked share link", () => {
    const draft = statementEmailDraft({
      email: "casey.harbor@example.com",
      periodLabel: "October 1 - October 31, 2026",
      shareUrl: "https://reports.example/share/abc",
      transferDate: "November 5, 2026"
    });
    const url = gmailComposeUrl(draft);
    assert.equal(draft.to, "casey.harbor@example.com");
    assert.ok(url.includes("casey.harbor%40example.com"));
    assert.ok(url.includes("share%2Fabc") || url.includes("share/abc"));
  });

  it("prints each statement and the summary as separate pages", () => {
    const html = ownerBatchPrintDocument([
      { title: "1463 - CASEY", html: "<article>Casey statement</article>" },
      { title: "Owner summary", html: "<article>Summary</article>" }
    ]);
    assert.equal(html.split("batch-print-page").length - 1, 2);
    assert.equal(html.includes("batch-print-label"), false);
    assert.ok(html.includes("Casey statement"));
    assert.ok(html.includes("Summary"));
    assert.equal(batchResultTitle("October", 2, 1), "2 October statements locked");
    assert.equal(batchResultTitle("October", 1, 1), "1 October statement locked");
    assert.equal(batchResultTitle("October", 3, 0), "October is locked");
  });
});

import { deliveryMime, liveDeliveryEnabled } from "./statement-email";

it("keeps live statement sends disabled on Vercel preview", () => {
  assert.equal(liveDeliveryEnabled("live", "preview"), false);
  assert.equal(liveDeliveryEnabled("test", "production"), false);
  assert.equal(liveDeliveryEnabled("live", "production"), true);
});

it("sends the same statement attachment and link exclusively to the company in test mode", () => {
  const url = "https://example.com/share/test-example";
  const pdf = Buffer.from("%PDF-1.7 statement fixture");
  const template = { subject: "Statement", message: "December" };
  const owner = "owner@example.com";
  const test = deliveryMime(template, url, pdf, "statement-2026-12.pdf", { test: true });
  const live = deliveryMime(template, url, pdf, "statement-2026-12.pdf", { test: false, email: owner });
  assert.deepEqual(test.split("\r\n").filter(s => /^(To|Cc|Bcc):/i.test(s)), ["To: " + statementSender]);
  assert.ok(!test.includes(owner));
  assert.ok(live.includes("To: " + owner));
  for (const mime of [test, live]) {
    assert.ok(mime.includes('filename="statement-2026-12.pdf"'));
    assert.ok(mime.includes(pdf.toString("base64")));
    assert.ok(mime.replaceAll("\r\n", "").includes(Buffer.from(template.message + "\n\nView statement online: " + url).toString("base64")));
  }
});

it("personalizes standard and saved monthly greetings without duplicating them", () => {
  for (const [name, first] of [["113-13 - CARL", "Carl"], ["ERAN MARON", "Eran"], ["1463 - NICOLE", "Nicole"]]) {
    for (const message of ["Hi,\nStatement", "Hi {firstName},\nStatement", "Hi {owner},\nStatement"]) {
      assert.equal(greetOwner(message, name), "Hi " + first + ",\nStatement");
    }
  }
  assert.equal(greetOwner("Statement", "Trust", "Carl"), "Hi Carl,\n\nStatement");
});

it("restricts annual send to the accountant in production or a one-time company test", () => {
  assert.equal(annualDestination(accountantEmail, true), null);
  assert.equal(annualDestination(testEmail, true), testEmail);
  assert.equal(annualDestination(accountantEmail, false), accountantEmail);
  assert.equal(annualDestination("owner@example.com", false), null);
  assert.equal(annualDestination(testEmail + ", owner@example.com", false), null);
});

describe("closeout printing", () => {
  async function pdf(...widths: number[]) {
    const doc = await PDFDocument.create();
    for (const width of widths) doc.addPage([width, 792]);
    return new Blob([new Uint8Array(await doc.save({ addDefaultPage: false }))], { type: "application/pdf" });
  }

  it("keeps all tax pages before statements and ACH, including draft status", async () => {
    const owners = await readCloseoutPdf(new Response(await pdf(610, 611, 612)));
    const result = await combineCloseout(await pdf(608, 609), owners, "December - Draft Taxes");
    const doc = await PDFDocument.load(await result.arrayBuffer());
    assert.equal(doc.getTitle(), "December - Draft Taxes");
    assert.deepEqual(doc.getPages().map(page => page.getWidth()), [608, 609, 610, 611, 612]);
  });

  it("shows holds and rejects login pages and empty sections", async () => {
    await assert.rejects(readCloseoutPdf(Response.json({ error: "Statement on hold" }, { status: 409 })), /Statement on hold/);
    await assert.rejects(readCloseoutPdf(new Response("<html>Sign in</html>")), /did not return a PDF/);
    await assert.rejects(combineCloseout(await pdf(612), await pdf(), "Test"), /no pages/);
  });
});

import { easternInstant, easternLabel, queueDelay } from "./statement-time";

it("schedules in Myrtle Beach time across year boundaries and daylight saving", () => {
  const winter = easternInstant("2026-12-31T21:15")!;
  assert.equal(winter.toISOString(), "2027-01-01T02:15:00.000Z");
  assert.match(easternLabel(winter), /9:15 PM ET/);
  assert.equal(easternInstant("2027-07-01T21:15")?.toISOString(), "2027-07-02T01:15:00.000Z");
  assert.equal(easternInstant("2027-03-14T02:30"), undefined);
  assert.equal(easternInstant("2027-11-07T01:30"), undefined);
  assert.equal(queueDelay(winter, winter.getTime() - 1234), 2);
  assert.equal(queueDelay(winter, 0), 5 * 86400);
});

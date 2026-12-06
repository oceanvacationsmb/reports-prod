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

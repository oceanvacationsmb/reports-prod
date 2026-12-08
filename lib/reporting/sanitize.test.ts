import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { addTableDataLabels, ownerStatementHtml, stripStatementOverview } from "@/lib/reporting/sanitize";

describe("shared statement tables", () => {
  it("labels every charge row and hides an empty invoice cell", () => {
    const html = `
      <table>
        <thead><tr><th>Property</th><th>Type</th><th>Note</th><th>Vendor</th><th>Amount</th><th>Invoice</th></tr></thead>
        <tbody>
          <tr><td>Recurring</td><td>Pool Cleaning</td><td>Base recurring charge</td><td>Recurring</td><td>$150.00</td><td></td></tr>
          <tr><td>Recurring</td><td>Pest Control</td><td>Base recurring charge</td><td>Recurring</td><td>$45.00</td><td></td></tr>
          <tr><td>Recurring</td><td>Landscaping</td><td>Base recurring charge</td><td>Recurring</td><td>$90.00</td><td> </td></tr>
        </tbody>
      </table>
    `;
    const labeled = addTableDataLabels(html);
    assert.equal(labeled.match(/data-label="Amount"/g)?.length, 3);
    assert.equal(labeled.match(/data-label="Type"/g)?.length, 3);
    assert.equal(labeled.match(/data-label="Invoice"/g)?.length, 3);
    assert.equal(labeled.match(/<td hidden data-label="Invoice">/g)?.length, 3);
    assert.match(labeled, /data-label="Amount">\$45\.00/);
    assert.match(labeled, /data-label="Vendor">Recurring<\/td><td data-label="Amount">\$90\.00/);
  });
});

it("removes booked night totals from owner statements while preserving reservation nights", () => {
  const report = '<dl><div><dt>Booked Nights</dt><dd>129</dd></div></dl>' +
    '<div class="property-metric"><span>Booked nights</span><strong>129</strong></div>' +
    '<table><thead><tr><th>Nights</th></tr></thead><tbody><tr><td>4</td></tr></tbody></table>';
  const copy = ownerStatementHtml(report, false);
  assert.doesNotMatch(copy, /Booked nights|129/i);
  assert.match(copy, /<th>Nights<\/th>[\s\S]*<td>4<\/td>/);
});

it("removes nested overview details from current and older statements without removing monthly details", () => {
  const header = '<header data-monthly-statement data-annual-summary-in-header><h1>Statement</h1>' +
    '<div class="statement-year-to-date"><h2>Annual Summary</h2><dl><div><dt>Net Accommodation</dt><dd>$700</dd></div></dl>' +
    '<div class="table-wrap"><table><tr><td>Overview property</td></tr></table></div></div>';
  const statement = '</header><h2 class="statement-month-summary">December Summary</h2>' +
    '<div class="payout-monthly-lines">Monthly figures</div><details><summary>Reservations</summary></details>';
  for (const marker of ["", "<!-- statement-year-overview-end -->"]) {
    const source = header + marker + '<section id="property-performance" class="property-performance">Projection</section>' + statement;
    const clean = stripStatementOverview(source);
    assert.doesNotMatch(clean, /Annual Summary|Overview property|Projection|data-annual-summary-in-header/);
    assert.match(clean, /<h1>Statement<\/h1>[\s\S]*December Summary[\s\S]*Monthly figures[\s\S]*Reservations/);
  }
});

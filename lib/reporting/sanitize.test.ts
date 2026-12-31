import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { styleReportTables, addTableDataLabels, ownerStatementHtml, stripStatementOverview } from "@/lib/reporting/sanitize";

describe("shared statement tables", () => {
  it("moves the saved explanation inline once and keeps the gross disclosure", () => {
    const saved = '<dl class="payout-statement-lines payout-monthly-lines"><div><dt>Net Accommodation</dt><dd>$700.00</dd></div></dl>' +
      '<div class="net-accommodation-note"><strong>Note:</strong> Net Accommodation represents rental revenue after fees.</div>' +
      '<div class="net-accommodation-note"><strong>Note:</strong> Gross Revenue includes cleaning fees.</div>';
    const copy = ownerStatementHtml(saved, true);
    assert.match(copy, /Net Accommodation <small [^>]*>\(Excludes cleaning,[^<]*<\/small><\/dt><dd>\$700\.00/);
    assert.doesNotMatch(copy, /Net Accommodation represents/);
    assert.match(copy, /Gross Revenue includes cleaning fees/);
    assert.equal(ownerStatementHtml(copy, true), copy);
  });

  it("labels every charge row and marks empty invoice cells for mobile cards", () => {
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
    assert.equal(labeled.match(/<td data-empty data-label="Invoice">/g)?.length, 3);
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

it("removes reservation gross breakdowns and totals even with detailed owner access", () => {
  const report = '<table><thead><tr><th>Guest Name</th><th data-statement-detail>Gross Payout</th>' +
    '<th data-statement-detail>Cleaning Fee</th><th>Accommodation Taxes</th><th>Net Acc.</th></tr></thead>' +
    '<tbody><tr><td>Sample Guest</td><td>$975.00</td><td>$125.00</td><td>$42.00</td><td>$850.00</td></tr></tbody>' +
    '<tfoot><tr><th>Totals</th><td>$975.00</td><td>$125.00</td><td>$42.00</td><td>$850.00</td></tr></tfoot></table>';
  const visible = ownerStatementHtml(report, false, true);
  assert.doesNotMatch(visible, /Gross Payout|Cleaning Fee|Accommodation Taxes|\$975\.00|\$125\.00|\$42\.00/);
  assert.match(visible, /<td>Sample Guest<\/td><td>\$850\.00<\/td>/);
  assert.match(visible, /<th>Totals<\/th><td>\$850\.00<\/td>/);
  assert.match(ownerStatementHtml(report, true, true, false, true), /Gross Payout[\s\S]*Cleaning Fee[\s\S]*Accommodation Taxes[\s\S]*\$975\.00/);
});

it("marks report deductions and totals while preserving the displayed amounts", () => {
  const html = '<table><thead><tr><th>Property</th><th>PMC</th><th>Cleaning Fee</th><th>Draft Due</th></tr></thead><tbody>' +
    '<tr><th scope="row">Cottage</th><td>$12.00</td><td>$45.00</td><td>$57.00</td></tr></tbody>' +
    '<tfoot><tr><th scope="row">Totals</th><td>$12.00</td><td>$45.00</td><td>$57.00</td></tr></tfoot></table>';
  const styled = styleReportTables(html);
  assert.match(styled, /<td data-report-deduction>\$12\.00<\/td><td data-report-deduction>\$45\.00<\/td><td>\$57\.00/);
  assert.match(styled, /<tfoot><tr data-report-total>/);
  assert.equal(styleReportTables(styled), styled);
});

it("keeps amount and invoice in columns four and five when note and vendor are blank", () => {
  const html = '<table><thead><tr><th>Type</th><th>Note</th><th>Vendor</th><th>Amount</th><th>Invoice</th></tr></thead>' +
    '<tbody><tr><td>Service</td><td></td><td></td><td>$70.00</td><td><a href="https://example.com">Invoice</a></td></tr></tbody></table>';
  const copy = addTableDataLabels(html);
  assert.doesNotMatch(copy, / hidden/);
  assert.match(copy, /data-label="Note"><\/td><td data-empty data-label="Vendor"><\/td><td data-label="Amount">\$70.00<\/td><td data-label="Invoice"><a href="https:\/\/example.com">Invoice/);
});

it("styles recurring monthly charges as deductions in the breakdown header, rows and total", () => {
  const html = styleReportTables('<table><thead><tr><th>Property</th><th>Recurring Monthly Charges</th><th>Owner Payout</th></tr></thead>' +
    '<tbody><tr><th>Owner-level</th><td>-$410.00</td><td>-$471.50</td></tr></tbody>' +
    '<tfoot><tr><th>Total</th><td>-$410.00</td><td>$13,736.87</td></tr></tfoot></table>');
  assert.ok(html.includes("<th data-report-deduction>Recurring Monthly Charges</th>"));
  assert.equal(html.split("<td data-report-deduction>-$410.00</td>").length - 1, 2);
  assert.ok(html.includes("<td>$13,736.87</td>"));
});

it("styles negative amounts and signs zero deductions on saved monthly statements", () => {
  const source = '<dl class="payout-statement-lines payout-monthly-lines">' +
    '<dt>Gross Payout</dt><dd>$0.00</dd><dt>Cleaning Deduction ($500 cap per stay)</dt><dd>-$500.00</dd>' +
    '<dt>Accommodation Taxes</dt><dd>$0.00</dd><dt>Net Accommodation</dt><dd>-$500.00</dd>' +
    '<dt>Draft Due</dt><dd>$0.00</dd></dl><table><tr><td>-$0.01</td></tr></table>';
  const styled = styleReportTables(source);
  assert.match(styled, /Cleaning Deduction<\/dt><dd data-report-deduction>-\$500\.00/);
  assert.match(styled, /Accommodation Taxes<\/dt><dd data-report-deduction>-\$0\.00/);
  assert.match(styled, /Net Accommodation<\/dt><dd data-report-deduction>-\$500\.00/);
  assert.match(styled, /<td data-report-deduction>-\$0\.01/);
  assert.match(styled, /Draft Due<\/dt><dd>\$0\.00/);
  assert.match(styled, /Gross Payout<\/dt><dd>\$0\.00/);
  assert.equal(styleReportTables(styled), styled);
});

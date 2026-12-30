# SC Online Filing: Preparation And Supervised Test

## Implemented

FILE SC ONLINE beside SC MyDORWAY opens the selected period's latest private
draft. Prepare draft loads the existing server-side monthly report and saves
the original official LocationsTemplate.xls unchanged, a populated BIFF8 XLS,
a JSON report snapshot and a draft monthly review PDF. Original Sheet1 and all
eight column labels are retained. Excel/OpenOffice is not needed.

Files, SHA-256 digests, period, coverage, checks, revision, review timestamps and
administrator audit entries live in MongoDB (scOnlineDrafts), never public Git or
ephemeral Render disk. All endpoints and downloads require administrator access.
Preparing again creates another draft without overwriting the previous one.

Property addresses, address line 2, physical unit type/number and ST-604 code
are permanent Property records in MongoDB, edited only in Owner Settings >
Tax Settings. Assigned properties receive a record automatically without a
reservation. Existing missing fields are backfilled server-side without replacing
saved choices. Unconfirmed new locations stay incomplete; no code is inferred
from a mailing city or internal listing nickname. Each assigned physical unit
has its own settings. No localStorage or local address-data file is used.
SC preparation snapshots those records; the draft location table is read-only.
Opening the latest period draft compares its locations with current Tax Settings.
Changed locations create a fresh unreviewed draft and regenerate XLS/PDF files,
preserving the earlier draft and keeping its period and financial amounts intact.
Unchanged settings do not create another draft. Historical draft-ID downloads
remain immutable; reviewing an outdated location snapshot is rejected.

Template source:
https://dor.sc.gov/sites/dor/files/Documents/MyDORWAY-templates/LocationsTemplate.xls

Verified ST-604 rev. 4/9/25 defaults: Myrtle Beach 2615, North Myrtle Beach 2620,
Surfside Beach 2883, unincorporated Horry County 1026. Unknown jurisdictions require
review. Codes must represent the actual location, not simply its postal city.
https://dor.sc.gov/sites/dor/files/forms/ST-604.pdf

Monthly report amounts are candidate sales, not a certified completed SC return.
Confirm exemptions/deductions, management dates, all locations and codes against
the actual return. Correct report amounts at the source, then prepare again.

## December 2026 test in January 2027

Suggested instruction: "Prepare December 2026 SC filing for supervised testing.
Check all properties and amounts. Do not submit a return or payment."

1. Select December 2026 under Taxes, FILE SC ONLINE, then Prepare draft.
2. Resolve missing addresses/codes in Owner Settings > Tax Settings, then prepare
   an updated draft. Review the complete list, including zero-sales
   locations, and reconcile its total with the monthly report.
3. Save and review the XLS/PDF. Confirm the actual SC taxable-sales amount.
4. Confirm the review checkbox and save. This marks supervised-test readiness
   only; it does not enable filing, upload or payment.
5. With the owner present, connect to MyDORWAY in an authorized browser session.
   Verify business, tax account, period, return state and locations workflow.
   Stop for MFA/CAPTCHA or authentication requiring the owner's action.
6. Test field mapping and XLS acceptance without submitting. Verify every
   property, code and total in the portal preview.

## Portal adapter pending

There is no authenticated portal browser worker, credential vault, automatic
session renewal, upload automation or submission code in this release. The API
reports portalConnected=false and submissionEnabled=false. No submit API or
hidden filing job exists. Dot does not gain Reports admin access from its Guesty
connection alone. One-time consent cannot guarantee permanent MyDORWAY access;
the portal can expire sessions or require MFA again.

After the supervised test, build an authenticated worker handoff bound to draft
ID, revision, artifact checksum, exact account and period. Bind each submission
approval to that immutable snapshot and require new review after changes. Check
existing filing status before retrying timeouts to prevent duplicate returns.
Return filing and location upload require separate receipts. Payment approval
must be separate and explicit. Never place credentials/cookies/bank information
in source control, client responses or report snapshots.

Official workflow:
https://dor.sc.gov/sales-use-tax-index/accommodations

## Shared Tasks

The Tasks icon beside the bell uses authenticated /api/calendar-tasks in Reports,
which forwards to https://shared-calendar-api.onrender.com. Open/completed lists,
add, edit, complete and permanent deletion use the same records as the shared
calendar. The shared assignee/added-by lists, adding people, creator-name management,
picture previews and new-task picture uploads are also available in Reports.
Pictures are resized locally to fit the existing Git-backed service's limits.
The existing calendar API accepts pictures when creating tasks, not during edits;
existing task attachments are retained during edits. No backend migration was made.
No migration or duplicate task database was introduced. The existing service's
storage/access model is unchanged; changing it requires separate approval.

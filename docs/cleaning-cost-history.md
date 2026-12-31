# Cleaning History and PAF

The existing full-year PMC page now requests and displays its PAF calculation
for later years as well as 2026. The 2026 receipt/grouped-fee formatting is not
changed. PAF uses the same existing residual-fee calculation, separate from
cleaning margin; it is not combined with cleaning gain or presented as overall
net company profit. Owner-facing receipt structure is unchanged.

Eran's automatic guest-turnover cleaning charge is $600 for check-ins from
January 1, 2027. Earlier charges and explicit reservation overrides are retained.
Canceled stays and owner-stay cleaning keep their existing rules. The common
calculation feeds the admin statement and owner portal; no Guesty charge or
reservation is edited by this change.

Private cleaning cost is $325 through 2026 and $400 from 2027 for Eran, unless an
explicit dated property cost has been saved. Other properties retain their
existing saved/default costs. `Property.cleaningCostHistory` stores effective
dates and costs in the existing database. The PMC page's PREV CF input edits
the prior calendar year's rate; its current-cost input edits the selected year.
Each save replaces only that year's entry, retaining earlier and future entries
atomically. The legacy undated cost is not overwritten.

Cleaning gain resolves a cost for each reservation's check-in date. Eran's new
600 charge is used for the corresponding margin. Existing guest-fee-based
cleaning-gain behavior remains unchanged for other owners. Missing costs remain
flagged rather than assumed to be zero. Private costs/history and gain are not
included in owner-facing property data or statements. Previously finalized
statement snapshots remain unchanged.

# Eran PMC Agreement

For the existing ERAN MARON draft/payout account, automatic PMC is 12% for
check-ins through December 31, 2026 and 10% for check-ins on or after January 1,
2027. This follows the existing check-in-based statement recognition: a stay
checking in during December and checking out during January remains a December
stay at 12%. The rule does not depend on the current date or the date a report is
opened, and applies to later years until the agreement is deliberately changed.

The shared formula is used by reservation calculations, statements, owner portal,
PMC income reports and the reservation editor. Report labels use the selected
period. A mixed-period report displays both rates and calculates each row using
its own check-in date. The stored base owner percentage is not rewritten.

Other owners, split contracts, existing explicit manual PMC overrides, cleaning
payment schedules and finalized statement snapshots remain intact. Historical
reports retain the 12% agreement even if the owner's stored base percentage is
later changed to 10%. Normal finalized-statement protections continue to apply;
existing saved copies are not bulk-recalculated or overwritten by this change.

Tests cover December 31 and January 1, cross-year stays, 2027 and subsequent
years, monthly and annual income, statement/portal parity, locked historical
figures, mixed date ranges, manual overrides and unrelated owners.

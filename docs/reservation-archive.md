# Server Reservation Archive

Reports preserves normalized Guesty reservations, including their original source
fields, in the existing MongoDB database when reading a report. The
`reservationArchive` collection retains the most recently observed copy per owner
and reservation. `reservationArchiveVersions` retains distinct content revisions.
`reservationOverrideArchive` retains observed saved edits and deletion flags.
These collections have no automatic expiry. No real reservation data is stored
in the source repository or local files.

Existing cache data is preserved before replacement. An older observation cannot
replace a newer archive snapshot. Failed archive writes stop cache replacement.
An empty subsequent feed does not clear the archive. Archive copies are not
automatically inserted into statement calculations: removed or canceled bookings
must not silently reappear. Finalized statements are not rewritten.

## Before Removing Old 400A

Sign into Reports as an administrator, open
`/api/admin/reservation-archive?year=2026`, and select **Back up current Guesty
data** while the old listing's reservations remain available. This explicitly
refreshes the full-year report and also preserves existing structured cache and
statement snapshots. Verify the archived old 400A booking list, including the
December booking, before removing the old listing. Repeat for any other years
that must be retained. `NMB - 400ANEW` is a separate listing.

The page is private and server-backed; GET only reads the archive. The backup
button writes archive copies but does not remove listings, restore bookings, or
change statements. It does not schedule a January 5 deletion.

## Limits

Capture runs on Reports reads or explicit backup, not on an unattended schedule.
It can preserve only data the Guesty report provides or that remains in existing
structured snapshots. The existing source query returns up to 1,000 reservations
per request; a year reaching that limit requires additional pagination before
claiming complete coverage. Previously lost data cannot be reconstructed.
Saved HTML reports remain unchanged, rather than being parsed into invented
reservation records. This is not a backup of Airbnb photos, messages, or reviews.

Database backups are still required to protect against database deletion or
infrastructure failure. Deployment alone does not verify production coverage;
the administrator must perform and check the pre-removal backup.

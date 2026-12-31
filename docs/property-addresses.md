# Property addresses

Every assigned property has an independent address record, including individual
units and owners who handle their own taxes. Admins edit these under Settings >
Owner Settings > Property Address. Address-only saves do not enable tax flags.

Opening the property settings creates missing assigned property records and fills
missing address fields from existing complete saved addresses. Generating Property
Revenue also saves complete, unambiguous Guesty listing addresses on the server.
Conflicting or incomplete sources are left for review, and existing saved address
fields are never silently overwritten. These are metadata updates only, not
statement, ACH, commission, or reservation updates.

The user-confirmed 400A / 400ANEW replacement can copy the old property's complete
saved physical address into a missing replacement address. No other property is
used as a source, and no reservation or financial history is copied. Production
values still require verification in an authenticated session; deployment alone
does not prove that every source address exists.

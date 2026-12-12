import { readAnnualSource } from "@/lib/annual-source-store";
import { Owner, User } from "@/lib/models";
import { annualAchEntries, eligibleForAnnual1099, inspectAnnualCsv, type ImportOwner } from "@/lib/reporting/annual-source-import";
import { ownerPortalProperties } from "@/lib/reporting/report-options";

export async function loadAnnualAchEntries(year: number, owners: ImportOwner[]) {
  const email = process.env.PRIMARY_ADMIN_EMAIL?.trim().toLowerCase();
  if (!email) return {};
  const account = await User.findOne({ email, role: "admin" }).select("_id").lean();
  if (!account) return {};
  const source = await readAnnualSource(String(account._id), year, "ach");
  if (!source) return {};
  const yearText = String(year);
  const allOwners = await Owner.find({ name: { $not: /^all properties$/i } })
    .select("name properties w9LegalName w9BusinessName archived").lean() as ImportOwner[];
  const includeEran = owners.some(owner => /^eran maron$/i.test(owner.name.trim()));
  const parsed = inspectAnnualCsv(source.content.toString("utf8"), "ach", yearText,
    allOwners.filter((owner) => eligibleForAnnual1099(owner.name) || (includeEran && /^eran maron$/i.test(owner.name.trim())))
      .map((owner) => ({ ...owner, _id: String(owner._id), properties: ownerPortalProperties(owner) })), new Date(), true, includeEran);
  return Object.fromEntries(owners.map((owner) => [owner._id,
    annualAchEntries(owner.name, yearText, parsed.achEntries[owner._id])]));
}

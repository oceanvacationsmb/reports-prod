const ignoredPropertyNames = new Set(["", "owner", "recurring", "unassigned"]);
export function sameProperty(left: string | undefined, right: string | undefined) {
  const normalize = (value: string | undefined) => (value || "").trim().toLowerCase().replace(/[^a-z0-9]+/g, "");
  const a = normalize(left);
  const b = normalize(right);
  return Boolean(a) && a === b;
}

export function reportPropertyChoices(...groups: Array<Array<string | undefined | null>>) {
  const names: string[] = [];
  const seen = new Set<string>();
  for (const group of groups) {
    for (const value of group) {
      const name = String(value || "").trim();
      const key = name.toLowerCase();
      if (!name || ignoredPropertyNames.has(key) || seen.has(key)) continue;
      seen.add(key);
      names.push(name);
    }
  }
  return names.sort((left, right) => left.localeCompare(right));
}

export function griAssignedProperties(owner?: { name: string; properties?: string[] }) {
  const assigned = owner?.properties || [];
  if (owner?.name.trim().toUpperCase() !== "SSK G REALTY LLC") return assigned;
  return [...assigned, "NMB - 1501", "NMB - 1704", "NMB - 1705"];
}

export function ownerPortalProperties(owner: { name: string; properties?: string[] }) {
  const assigned = griAssignedProperties(owner);
  return reportPropertyChoices(assigned, owner.name.trim().toUpperCase() === "BREAKERS 1670 LLC" ? ["MB - BRK-1670"] : []);
}

export function ownerStatementAssignedProperties(owner: { name: string; properties?: string[] }) {
  // Retired listings retain their statement history without aliasing a replacement listing.
  return reportPropertyChoices(ownerPortalProperties(owner),
    owner.name.trim().toUpperCase() === "ERAN MARON" ? ["NMB - 400A"] : []);
}

export function reportYearChoices(today = new Date()) {
  const year = Math.max(2026, today.getFullYear());
  return {
    defaultYear: String(year),
    years: Array.from({ length: year - 2026 + 2 }, (_, index) => 2026 + index)
  };
}

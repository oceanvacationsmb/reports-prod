type VisibilityOwner = {
  name?: string;
  type?: string;
  w9LegalName?: string;
  w9BusinessName?: string;
  grossViewEnabled?: boolean;
};

export function ownerGrossViewLocked(owner: VisibilityOwner) {
  return /^eran maron$/i.test(owner.name?.trim() || "");
}

export function ownerReservationGrossVisible(owner: VisibilityOwner) {
  return owner.type === "draft" && ownerGrossViewLocked(owner);
}

export function hasFullYearPropertyProgress(owner: VisibilityOwner) {
  return [owner.name, owner.w9LegalName, owner.w9BusinessName].some((name) =>
    /^(eran maron|gho revocable trust)$/i.test(name?.trim() || ""));
}

// An explicit opt-in starts from a clean slate, independent of old global grants.
export function ownerGrossSummaryVisible(owner: VisibilityOwner) {
  return !ownerGrossViewLocked(owner) && owner.grossViewEnabled === true;
}

export function ownerReportVisibility(owner: VisibilityOwner) {
  const propertyProgress = ownerGrossViewLocked(owner);
  const detailed = propertyProgress || ownerGrossSummaryVisible(owner);
  return { detailedStatement: detailed, detailedAnnual: detailed, propertyProgress };
}

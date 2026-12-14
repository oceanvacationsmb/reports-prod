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

// Legacy opt-ins cannot expose gross figures in standard owner reports.
export function ownerGrossSummaryVisible(_owner: VisibilityOwner) {
  return false;
}

export function ownerReportVisibility(owner: VisibilityOwner) {
  const propertyProgress = ownerGrossViewLocked(owner);
  const detailed = propertyProgress || ownerGrossSummaryVisible(owner);
  return { detailedStatement: detailed, detailedAnnual: false, propertyProgress };
}

type VisibilityOwner = {
  name?: string;
  w9LegalName?: string;
  w9BusinessName?: string;
  allowDetailedStatement?: boolean;
  allowDetailedAnnualStatement?: boolean;
};

export function hasFullYearPropertyProgress(owner: VisibilityOwner) {
  return [owner.name, owner.w9LegalName, owner.w9BusinessName].some((name) =>
    /^(eran maron|gho revocable trust)$/i.test(name?.trim() || ""));
}

export function ownerReportVisibility(owner: VisibilityOwner) {
  const fullYearProgress = hasFullYearPropertyProgress(owner);
  const detailedStatement = owner.allowDetailedStatement ?? fullYearProgress;
  return {
    detailedStatement,
    detailedAnnual: owner.allowDetailedAnnualStatement ?? fullYearProgress,
    propertyProgress: fullYearProgress && detailedStatement
  };
}

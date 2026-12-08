type VisibilityOwner = {
  name?: string;
  w9LegalName?: string;
  w9BusinessName?: string;
  allowDetailedStatement?: boolean;
  allowDetailedAnnualStatement?: boolean;
  allowStatementGrossSummary?: boolean;
  reportVisibilityConfigured?: boolean;
};

export function hasFullYearPropertyProgress(owner: VisibilityOwner) {
  return [owner.name, owner.w9LegalName, owner.w9BusinessName].some((name) =>
    /^(eran maron|gho revocable trust)$/i.test(name?.trim() || ""));
}

export function previewReportVisibility(owner: VisibilityOwner) {
  return process.env.VERCEL_ENV === "preview" && Boolean(owner.name) && owner.reportVisibilityConfigured !== true;
}

export function ownerGrossSummaryVisible(owner: VisibilityOwner) {
  return !hasFullYearPropertyProgress(owner) && (previewReportVisibility(owner) || owner.allowStatementGrossSummary === true);
}

export function ownerReportVisibility(owner: VisibilityOwner) {
  const fullYearProgress = hasFullYearPropertyProgress(owner);
  const preview = previewReportVisibility(owner);
  const detailedStatement = preview || (owner.allowDetailedStatement ?? fullYearProgress);
  return {
    detailedStatement,
    detailedAnnual: preview || (owner.allowDetailedAnnualStatement ?? fullYearProgress),
    propertyProgress: fullYearProgress && detailedStatement
  };
}

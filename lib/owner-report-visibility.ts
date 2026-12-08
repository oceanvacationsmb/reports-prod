type VisibilityOwner = {
  name?: string;
  type?: string;
  w9LegalName?: string;
  w9BusinessName?: string;
  allowDetailedStatement?: boolean;
  allowDetailedAnnualStatement?: boolean;
  allowStatementGrossSummary?: boolean;
  reportVisibilityConfigured?: boolean;
};

export function ownerReservationGrossVisible(owner: VisibilityOwner) {
  return owner.type === "draft" && /^eran maron$/i.test(owner.name?.trim() || "");
}

export function hasFullYearPropertyProgress(owner: VisibilityOwner) {
  return [owner.name, owner.w9LegalName, owner.w9BusinessName].some((name) =>
    /^(eran maron|gho revocable trust)$/i.test(name?.trim() || ""));
}

export function previewReportVisibility(owner: VisibilityOwner) {
  return process.env.VERCEL_ENV === "preview" && Boolean(owner.name) && owner.reportVisibilityConfigured !== true;
}

export function ownerGrossSummaryVisible(owner: VisibilityOwner, allowGrossView?: boolean) {
  return !hasFullYearPropertyProgress(owner) && (allowGrossView ?? (previewReportVisibility(owner) || owner.allowStatementGrossSummary === true));
}

export function ownerReportVisibility(owner: VisibilityOwner, allowGrossView?: boolean) {
  const fullYearProgress = hasFullYearPropertyProgress(owner);
  if (allowGrossView !== undefined) {
    const detailed = fullYearProgress || allowGrossView;
    return { detailedStatement: detailed, detailedAnnual: detailed, propertyProgress: fullYearProgress };
  }
  const preview = previewReportVisibility(owner);
  const detailedStatement = preview || (owner.allowDetailedStatement ?? fullYearProgress);
  return {
    detailedStatement,
    detailedAnnual: preview || (owner.allowDetailedAnnualStatement ?? fullYearProgress),
    propertyProgress: fullYearProgress && detailedStatement
  };
}

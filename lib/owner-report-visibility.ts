type VisibilityOwner = {
  name?: string;
  type?: string;
  w9LegalName?: string;
  w9BusinessName?: string;
  allowDetailedStatement?: boolean;
  allowDetailedAnnualStatement?: boolean;
  allowStatementGrossSummary?: boolean;
  reportVisibilityConfigured?: boolean;
  allowGrossView?: boolean;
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

function grossViewOverride(owner: VisibilityOwner) {
  return owner.allowGrossView ?? ([owner.name, owner.w9LegalName].some((name) =>
    /^(11313carl|carlhrichards|carlrichards)$/.test((name || "").toLowerCase().replace(/[^a-z0-9]/g, ""))
  ) ? false : undefined);
}

export function ownerGrossSummaryVisible(owner: VisibilityOwner, allowGrossView?: boolean) {
  return !hasFullYearPropertyProgress(owner) && (grossViewOverride(owner) ?? allowGrossView ?? (previewReportVisibility(owner) || owner.allowStatementGrossSummary === true));
}

export function ownerReportVisibility(owner: VisibilityOwner, allowGrossView?: boolean) {
  const fullYearProgress = hasFullYearPropertyProgress(owner);
  const configured = grossViewOverride(owner) ?? allowGrossView;
  if (configured !== undefined) {
    const detailed = fullYearProgress || configured;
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

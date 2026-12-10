export const staffReports = [
  ["statement", "Statements"], ["income", "PMC Report"], ["gri", "Property Revenue"], ["1099", "Annual Reports"]
] as const;
export type StaffReport = (typeof staffReports)[number][0];
export type StaffAccess = "admin" | "user";

export function effectiveStaffReports(username: string, permissions?: StaffReport[]) {
  return permissions ?? staffReports.map(([key]) => key).filter((key) => username !== "ronda" || key !== "statement");
}

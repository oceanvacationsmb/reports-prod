import type { DateRangeCharge } from "@/lib/types";

type OwnerSchedule = {
  name: string;
  managementStartMonth?: string;
  dateRangeRecurringCharges?: DateRangeCharge[];
};

export function isLora12014(name: string) {
  return /^120-14\s*-\s*lora sullins$/i.test(name.trim());
}

export function ownerSchedule(owner: OwnerSchedule) {
  const ranges = owner.dateRangeRecurringCharges || [];
  const legacy = owner.managementStartMonth === undefined && isLora12014(owner.name);
  if (!legacy) return { startMonth: owner.managementStartMonth || "", ranges };

  return {
    startMonth: "2027-01",
    ranges: ranges.map((charge) => {
      const label = charge.label.trim().toLowerCase();
      const winter = charge.startDate === "2026-11-01" &&
        ((label === "pool cleaning" && charge.endDate === "2027-02-28") ||
         (label === "landscaping" && charge.endDate === "2027-03-31"));
      const summer = label === "pool cleaning" && charge.startDate === "2026-03-31" &&
        charge.endDate === "2027-10-31";
      return winter || summer ? { ...charge, schedule: "annual" as const } : charge;
    })
  };
}

export function managedForAccountantYear(owner: Pick<OwnerSchedule, "name" | "managementStartMonth">, year: number) {
  const start = ownerSchedule(owner).startMonth;
  if (year === 2026 && /^120[\s-]*14(?:\s|-|$)/i.test(owner.name.trim())) return false;
  return !start || start <= year + "-12";
}

// Mike's historical monthly service was also entered as a finite July–November rule.
export function isMike20427(name: string) {
  return name.toLowerCase().replace(/[^a-z0-9]/g, "") === "20427mike";
}

export function isMikePestRange(charge: DateRangeCharge) {
  return charge.schedule !== "annual" && charge.startDate === "2026-07-01" && charge.endDate === "2026-11-30" &&
    charge.label.trim().toLowerCase() === "pest control" && Number(charge.amount) === 45;
}

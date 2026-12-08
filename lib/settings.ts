import { connectDb } from "@/lib/db";
import { Setting } from "@/lib/models";
import type { AppSettings, TenNinetyNineBasis } from "@/lib/types";

export const defaultSettings: AppSettings = {
  guestyCacheTtlMinutes: Number(process.env.DEFAULT_GUESTY_CACHE_TTL_MINUTES || 30),
  defaultCleaningCaps: [],
  allowGrossView: true,
  tenNinetyNineBasis: "ownerPayout"
};

function basis(value: unknown): TenNinetyNineBasis {
  return value === "grossRents" ? "grossRents" : "ownerPayout";
}

export async function getSettings(): Promise<AppSettings> {
  await connectDb();
  const setting = await Setting.findOne({ key: "app" }).lean();
  const stored = (setting?.value || {}) as AppSettings;
  return {
    ...defaultSettings,
    ...stored,
    tenNinetyNineBasis: basis(stored.tenNinetyNineBasis)
  };
}

export async function saveSettings(value: Partial<AppSettings>) {
  await connectDb();
  const updates = Object.fromEntries(Object.entries(value).filter(([, item]) => item !== undefined)
    .map(([key, item]) => [`value.${key}`, item]));
  if (Object.keys(updates).length) {
    await Setting.updateOne({ key: "app" }, { $set: updates }, { upsert: true });
  }
  return getSettings();
}

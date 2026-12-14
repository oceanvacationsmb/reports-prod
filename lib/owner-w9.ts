import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { z } from "zod";

export const ownerW9Fields = {
  w9LegalName: z.string().trim().max(160).optional(),
  w9BusinessName: z.string().trim().max(160).optional(),
  w9TinType: z.enum(["EIN", "SSN"]).optional(),
  w9Tin: z.string().trim().regex(/^(?:\d{9}|\d{2}-\d{7}|\d{3}-\d{2}-\d{4})?$/, "Enter a nine-digit EIN or SSN.").optional()
};

export class OwnerW9Error extends Error {}

function encryptionKey() {
  const key = process.env.OWNER_W9_ENCRYPTION_KEY?.trim();
  if (!key) throw new OwnerW9Error("OWNER_W9_ENCRYPTION_KEY is missing from this deployment.");
  if (!/^[a-f\d]{64}$/i.test(key)) {
    const message = "OWNER_W9_ENCRYPTION_KEY must contain exactly 64 hexadecimal characters.";
    if (process.env.VERCEL_ENV !== "preview") throw new OwnerW9Error(message);

    const hasNonHex = /[^a-f\d]/i.test(key);
    throw new OwnerW9Error(
      `${message} Preview received ${key.length} characters after trimming, with ${hasNonHex ? "some" : "no"} non-hexadecimal characters.`
    );
  }
  return Buffer.from(key, "hex");
}

export function ownerTinUpdate(value: string | undefined, kind: "EIN" | "SSN" | undefined) {
  if (!value) return {};
  if (!kind) throw Object.assign(new Error("Choose EIN or SSN."), { status: 400 });
  const digits = value.replace(/\D/g, "");
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(), iv);
  cipher.setAAD(Buffer.from(kind));
  const encrypted = Buffer.concat([cipher.update(digits, "utf8"), cipher.final()]);
  return {
    w9TinType: kind,
    w9TinLast4: digits.slice(-4),
    w9TinEncrypted: [iv, cipher.getAuthTag(), encrypted].map((part) => part.toString("base64url")).join(".")
  };
}

export function readOwnerTin(record?: { w9TinType?: string; w9TinEncrypted?: string } | null): { type: "EIN" | "SSN"; value: string } | null {
  const type = record?.w9TinType;
  if ((type !== "EIN" && type !== "SSN") || !record?.w9TinEncrypted) return null;
  const [iv, tag, ciphertext] = record.w9TinEncrypted.split(".").map((value) => Buffer.from(value, "base64url"));
  const key = encryptionKey();
  let digits: string;
  try {
    const decipher = createDecipheriv("aes-256-gcm", key, iv);
    decipher.setAAD(Buffer.from(type));
    decipher.setAuthTag(tag);
    digits = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
  } catch {
    throw new OwnerW9Error("The saved owner tax ID could not be decrypted with this deployment’s W-9 key.");
  }
  if (!/^\d{9}$/.test(digits)) throw new OwnerW9Error("Stored owner tax ID is invalid.");
  const value = type === "EIN" ? digits.replace(/^(\d{2})(\d{7})$/, "$1-$2")
    : digits.replace(/^(\d{3})(\d{2})(\d{4})$/, "$1-$2-$3");
  return { type, value };
}

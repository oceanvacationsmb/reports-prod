import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

export function ownerPasswordCopyKey() {
  const value = process.env.OWNER_PASSWORD_COPY_KEY || "";
  if (!/^[a-f0-9]{64}$/i.test(value)) {
    throw Object.assign(new Error("Owner password storage is not configured."), { status: 503 });
  }
  return Buffer.from(value, "hex");
}

export function sealOwnerPassword(password: string, loginId: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", ownerPasswordCopyKey(), iv);
  cipher.setAAD(Buffer.from(loginId));
  const ciphertext = Buffer.concat([cipher.update(password, "utf8"), cipher.final()]);
  return [iv, cipher.getAuthTag(), ciphertext].map((part) => part.toString("base64url")).join(".");
}

export function unsealOwnerPassword(value: string, loginId: string) {
  const [iv, tag, ciphertext] = value.split(".").map((part) => Buffer.from(part, "base64url"));
  const decipher = createDecipheriv("aes-256-gcm", ownerPasswordCopyKey(), iv);
  decipher.setAAD(Buffer.from(loginId));
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString("utf8");
}

import type { PropertyLike } from "@/lib/types";

export type PostalAddress = {
  street: string;
  city: string;
  state: string;
  postalCode: string;
};

const POSTAL = /^(\d{5})(?:-\d{4})?$/;
const STATE = /^[A-Za-z]{2}$/;

export function streetAndUnit(value: string) {
  const text = value.trim();
  const match = text.match(/^(.*?)(?:,\s*|\s+)(unit|apt\.?|apartment|suite|ste\.?|#)\s*#?\s*([A-Za-z0-9][A-Za-z0-9 -]*)$/i);
  if (!match) return { street: text, unitType: "", unit: "" };
  const kind = match[2].toLowerCase().replace(/\.$/, "");
  return { street: match[1].replace(/,\s*$/, "").trim(), unitType: kind === "apartment" || kind === "apt" ? "APT" : kind === "suite" || kind === "ste" ? "STE" : "UNIT", unit: match[3].trim() };
}

export function synchronizedAddressFields<T extends { reportAddress?: string }>(value: T) {
  if (!value.reportAddress?.trim()) return value;
  const address = parseSingleLineAddress(value.reportAddress);
  if (!addressIsComplete(address)) return value;
  return { ...value, reportAddress: value.reportAddress.trim(), ...address };
}

export function postalAddressFromProperty(property?: Pick<PropertyLike, "reportAddress" | "street" | "street2" | "unitType" | "unit" | "city" | "state" | "postalCode"> | null): PostalAddress {
  const street = property?.street?.trim() || "";
  const city = property?.city?.trim() || "";
  const state = property?.state?.trim() || "";
  const postalCode = property?.postalCode?.trim() || "";
  const address = street || city || state || postalCode ? { street, city, state, postalCode } : parseSingleLineAddress(property?.reportAddress || "");
  if (property?.unit === undefined && !property?.street2) return address;
  const parts = streetAndUnit(address.street);
  const unit = property?.unit ?? parts.unit;
  return { ...address, street: [parts.street, property?.street2, unit ? `${property?.unitType || parts.unitType || "UNIT"} ${unit}` : ""].filter(Boolean).join(", ") };
}

export function parseSingleLineAddress(value: string): PostalAddress {
  const text = value.trim().replace(/\s+/g, " ");
  if (!text) return { street: "", city: "", state: "", postalCode: "" };
  const parts = text.split(",").map((part) => part.trim()).filter(Boolean);
  const cityStateZip = parts.length >= 2 ? parts[parts.length - 1].match(/^(.+?)\s+([A-Za-z]{2})\s+(\d{5}(?:-\d{4})?)$/) : null;
  if (cityStateZip) return { street: parts.slice(0, -1).join(", "), city: cityStateZip[1].trim(), state: cityStateZip[2].toUpperCase(), postalCode: cityStateZip[3] };
  if (parts.length >= 3) {
    const stateZip = parts[parts.length - 1].match(/^([A-Za-z]{2})\s+(\d{5}(?:-\d{4})?)$/);
    if (stateZip) {
      const city = parts[parts.length - 2].replace(/,+$/g, "").trim();
      const street = parts.slice(0, -2).join(", ");
      if (street && city) return { street, city, state: stateZip[1].toUpperCase(), postalCode: stateZip[2] };
    }
    const postalCode = parts[parts.length - 1];
    const state = parts[parts.length - 2];
    if (STATE.test(state) && POSTAL.test(postalCode)) {
      const city = parts[parts.length - 3].replace(/,+$/g, "").trim();
      const street = parts.slice(0, -3).join(", ");
      if (street && city) return { street, city, state: state.toUpperCase(), postalCode };
    }
  }
  if (parts.length === 2) {
    const street = parts[0];
    const tail = parts[1].match(/^(.*)\s+([A-Za-z]{2})\s+(\d{5}(?:-\d{4})?)$/);
    if (tail) {
      return { street, city: tail[1].replace(/,+$/g, "").trim(), state: tail[2].toUpperCase(), postalCode: tail[3] };
    }
  }
  const loose = text.match(/^(.*?),\s*(.+?)\s+([A-Za-z]{2})\s+(\d{5}(?:-\d{4})?)$/);
  if (loose) {
    return { street: loose[1].trim(), city: loose[2].replace(/,+$/g, "").trim(), state: loose[3].toUpperCase(), postalCode: loose[4] };
  }
  return { street: text, city: "", state: "", postalCode: "" };
}

export function localityLine(address: PostalAddress) {
  const stateZip = [address.state, address.postalCode].filter(Boolean).join(" ");
  return [address.city, stateZip].filter(Boolean).join(", ");
}

export function singleLineAddress(address: PostalAddress) {
  return [address.street, localityLine(address)].filter(Boolean).join(", ");
}

export function addressIsComplete(address: PostalAddress) {
  return Boolean(address.street && address.city && address.state && address.postalCode);
}

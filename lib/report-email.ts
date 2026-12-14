export const accountantEmail = "ayemialyanava@godboldcpas.com";
export const testEmail = "oceanvacationsmb@gmail.com";

export function annualDestination(address: string, preview: boolean) {
  const email = address.trim().toLowerCase();
  if (email === testEmail || (!preview && email === accountantEmail)) return email;
  return null;
}

export function greetOwner(message: string, owner: string, greetingName?: string) {
  const name = greetingName?.trim() || owner.replace(/^[\d][\dA-Za-z/-]*\s*-\s*(?=[a-z])/i, "").trim();
  const first = name.split(/[\s,]+/)[0] || "";
  const friendly = /^[A-Z]{3,}$/.test(first) ? first[0] + first.slice(1).toLowerCase() : first;
  const hi = friendly ? "Hi " + friendly + "," : "Hi,";
  const text = message.trimStart().replace(/\{firstName\}/g, () => friendly);
  if (/^hi\b[^\r\n,]*,/i.test(text)) return text.replace(/^hi\b[^\r\n,]*,/i, () => hi);
  return hi + "\n\n" + text;
}

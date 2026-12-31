import { parse } from "csv-parse/browser/esm/sync";
import { keyOf, type Review, type Instruction } from "./ach-records";

const fields = ["Recipient Name", "ID Number", "Account Number", "Account Type", "Routing Number"];
const header = ["Owner Key", "Owner", "Split", ...fields];
export const bankFields = [...fields, "DR/CR", "Amount"];
export const maxBytes = 3_000_000;
export type Recipient = {
  owner: string; split: string; name: string; id: string; account: string; type: string; routing: string;
};
export type Separator = "," | "\t" | "|";

function delimited(rows: string[][], separator: Separator) {
  return rows.map(row => row.map(value => {
    if (/^[\s]*[=+@-]|[\x00-\x1f\x7f]/.test(value)) throw new Error("Unsafe character in a file field.");
    return value.includes(separator) || value.includes('"') ? '"' + value.replaceAll('"', '""') + '"' : value;
  }).join(separator)).join("\r\n") + "\r\n";
}

export function recipientTemplate(lines: Instruction[]) {
  return delimited([header, ...lines.map(line => [keyOf(line), line.name, line.account, "", "", "", "", ""])], ",");
}

export function parseRecipients(text: string) {
  let rows: string[][];
  try {
    rows = parse(text, { bom: true, skip_empty_lines: true, trim: true, max_record_size: 2048 });
  } catch {
    throw new Error("Invalid CSV. Check the commas and quotes in the recipient template.");
  }
  if (JSON.stringify(rows.shift()) !== JSON.stringify(header)) throw new Error("Use the recipient template with its original headers.");
  const recipients = new Map<string, Recipient>();
  const seen = new Set<string>();
  for (const [i, [key, owner, split, name, id, account, type, routing]] of rows.entries()) {
    const fail = (message: string) => { throw new Error("Row " + (i + 2) + ": " + message); };
    if (!key || !owner || seen.has(key)) fail("Missing or duplicate owner key.");
    seen.add(key);
    if (![name, id, account, type, routing].some(Boolean)) continue;
    if (!name || !id || ![name, id].every(value => /^[A-Za-z0-9][A-Za-z0-9 .,'&()/#_-]*$/.test(value))) {
      fail("Check recipient name and ID. Use plain text starting with a letter or digit.");
    }
    if (!/^\d{1,17}$/.test(account) || /^0+$/.test(account)) fail("Enter an account number of 1–17 digits.");
    if (!/^\d{9}$/.test(routing) || /^0+$/.test(routing) ||
        [...routing].reduce((sum, digit, j) => sum + Number(digit) * [3, 7, 1][j % 3], 0) % 10) {
      fail("Check the nine-digit ABA routing number, including leading zeros.");
    }
    if (!/^(checking|savings)$/i.test(type)) fail("Enter Checking or Savings.");
    recipients.set(key, { owner, split, name, id, account, type: type.toLowerCase() === "checking" ? "Checking" : "Savings", routing });
  }
  if (!recipients.size) throw new Error("Fill in at least one recipient before uploading.");
  return recipients;
}

export function hold(line: Review["lines"][number], recipient?: Recipient) {
  if (line.status || line.exportHold) return line.status || line.exportHold;
  if (!Number.isSafeInteger(line.amount) || line.amount <= 0 || line.amount > 9999999999) return "Invalid amount";
  if (!recipient) return "Missing recipient";
  if (line.name !== recipient.owner || line.account !== recipient.split) return "Owner or split changed";
  return "";
}

export function bankFile(review: Review, selected: Instruction[], recipients: Map<string, Recipient>,
  kind: Instruction["kind"], separator: Separator, includeHeader: boolean) {
  const rows = includeHeader ? [bankFields] : [];
  const used = new Set<string>();
  if (!selected.length) throw new Error("Select at least one recipient.");
  for (const line of selected) {
    const matches = review.lines.filter(current => keyOf(current) === keyOf(line));
    const current = matches[0];
    const r = recipients.get(keyOf(line));
    if (matches.length !== 1 || !r || hold(current, r) || current.kind !== kind || line.kind !== kind ||
        current.amount !== line.amount || current.name !== line.name) {
      throw new Error("ACH instructions changed or are on hold. Reload the report and review again.");
    }
    const destination = r.routing + ":" + r.account;
    if (used.has(destination)) throw new Error("Multiple selected rows use the same bank account. Review them separately.");
    used.add(destination);
    rows.push([r.name, r.id, r.account, r.type, r.routing, kind === "draft" ? "DR" : "CR", (current.amount / 100).toFixed(2)]);
  }
  const file = delimited(rows, separator);
  if (new TextEncoder().encode(file).length > maxBytes) throw new Error("File exceeds 3 MB. Select fewer recipients.");
  return file;
}

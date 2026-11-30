import { NextRequest } from "next/server";
import { assertAdmin } from "@/lib/auth";
import { fail, ok } from "@/lib/http";

const sources = [
  { name: "Horry County", url: "https://www.horrycountysc.gov/media/vhgfoip4/accommodations-form.pdf" },
  { name: "Myrtle Beach", url: "https://cms6.revize.com/revize/myrtlebeachsc/HOSP%20Blank%202022%20Form%20%28FILLABLE%29.pdf?t=202212061522470" },
  { name: "North Myrtle Beach", url: "https://www.nmb.us/DocumentCenter/View/512/Hospitality-Fee-Submission-Form-PDF" },
  { name: "Surfside Beach", url: "https://www.surfsidebeach.org/DocumentCenter/View/4894/Hospitality-Accommodations-and-Admissions-Tax-Form-2026-Fillable" },
  { name: "Georgetown County", url: "https://www.gtcountysc.gov/DocumentCenter/View/573/Hospitality-and-Accommodation-Tax-Reporting-Form-PDF" }
];

async function inspectForm({ name, url }: (typeof sources)[number]) {
  try {
    const response = await fetch(url, {
      cache: "no-store",
      redirect: "manual",
      headers: { Range: "bytes=0-1023" },
      signal: AbortSignal.timeout(5000)
    });
    let status = "Source temporarily unavailable. Try the check again.";
    try {
      if (response.status >= 300 && response.status < 400) {
        status = "Form URL redirects. Inspect form URL before replacing the saved template.";
      } else if (response.status === 404 || response.status === 410) {
        status = "Form not found. Inspect form URL.";
      } else if (response.status === 401 || response.status === 403) {
        status = "The source blocked the automated check. Open the form link in your browser.";
      } else if (response.ok) {
        const reader = response.body?.getReader();
        try {
          const first = await reader?.read();
          const prefix = new TextDecoder().decode(first?.value?.subarray(0, 1024));
          status = prefix.includes("%PDF-") ? "PDF available" : "No PDF found at this address. Inspect form URL.";
        } finally {
          await reader?.cancel().catch(() => {});
        }
      }
    } finally {
      if (!response.body?.locked) await response.body?.cancel().catch(() => {});
    }
    return { name, url, status };
  } catch {
    return { name, url, status: "Source temporarily unavailable. Try the check again." };
  }
}

export async function GET(req: NextRequest) {
  try {
    assertAdmin(req);
    return ok({ sources: await Promise.all(sources.map(inspectForm)) });
  } catch (error) {
    return fail(error);
  }
}

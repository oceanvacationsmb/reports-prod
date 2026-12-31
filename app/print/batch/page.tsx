import { redirect } from "next/navigation";
import { isPrimaryAdmin, userFromCookies } from "@/lib/auth";
import { buildOwnerBatchPrint } from "@/lib/owner-batch-server";

export default async function PrintBatchPage({
  searchParams
}: {
  searchParams: Promise<{ month?: string; year?: string; print?: string; section?: string }>;
}) {
  const user = await userFromCookies();
  if (!user || !isPrimaryAdmin(user)) redirect("/login");
  const params = await searchParams;
  const month = Number(params.month);
  const year = Number(params.year);
  if (!Number.isInteger(month) || month < 1 || month > 12 || !Number.isInteger(year)) redirect("/dashboard");
  let html: string;
  try {
    html = await buildOwnerBatchPrint(month, year, params.section === "statements" ? "statements" : "batch");
  } catch (error) {
    if (!(error instanceof Error) || !("status" in error) || error.status !== 409) throw error;
    return <main className="print-report-screen">
      <h1>Statement packet on hold</h1>
      <p role="alert">{error.message}</p>
      <p>Check the original statement for {month}/{year}. No partial packet was generated.</p>
    </main>;
  }

  return (
    <main className="print-report-screen">
      <div className="print-toolbar">
        <button type="button" id="print-batch-button" className="primary-action">
          Print
        </button>
      </div>
      <section className="print-report-document" dangerouslySetInnerHTML={{ __html: html }} />
      <script
        dangerouslySetInnerHTML={{
          __html: `
            document.getElementById('print-batch-button')?.addEventListener('click', () => window.print());
            ${params.print === "1" ? "window.addEventListener('load', () => setTimeout(() => window.print(), 250));" : ""}
          `
        }}
      />
    </main>
  );
}

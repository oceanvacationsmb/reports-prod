"use client";

import { useEffect, useState } from "react";
import { Check, Download, X } from "lucide-react";
import type { PropertyTaxReport } from "@/lib/reporting/report-taxes";

export type GeneratedTaxPdf = { id: string; name: string; pdf?: string; error?: string; draftReason?: string; schedule?: Filing["unassigned"]; incompleteCoverage?: boolean };

export const taxPdfChoices = [
  { id: "georgetown", name: "Georgetown County" },
  { id: "surfside", name: "Surfside Beach" },
  { id: "horry", name: "Horry County" },
  { id: "myrtle", name: "Myrtle Beach" },
  { id: "north-myrtle", name: "North Myrtle Beach" }
] as const;

type Filing = {
  jurisdictions: Array<{ settings: { id: string; name: string; formKind: string }; active: boolean }>;
  unassigned: Array<{ property: string; amountToReport: number }>;
};

export function TaxFormsPanel({ month, year, monthsLate, onGenerated, onProgress, testReport }: {
  month: string; year: string; monthsLate: string;
  onGenerated: (files: GeneratedTaxPdf[]) => void;
  onProgress?: (completed: number | null) => void;
  testReport?: PropertyTaxReport;
}) {
  const [files, setFiles] = useState<GeneratedTaxPdf[]>([]);
  const [unassigned, setUnassigned] = useState<Filing["unassigned"]>([]);
  const [completed, setCompleted] = useState(0);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    async function generate() {
      try {
        const response = await fetch(`/api/tax-forms?month=${month}&year=${year}&monthsLate=${monthsLate}&fill=1`, { signal: controller.signal });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || "Unable to generate tax PDFs.");
        if (controller.signal.aborted) return;
        const filing: Filing = data.filing;
        const generated: GeneratedTaxPdf[] = [];
        const overlays = testReport ? await import("@/lib/tax-forms/test-overlays") : null;
        for (const [index, { id: kind, name }] of taxPdfChoices.entries()) {
          if (controller.signal.aborted) return;
          const overlay = overlays && testReport ? await overlays.generateTestForm(
            kind, testReport, Number(year), Number(month), Number(monthsLate), controller.signal
          ) : null;
          if (controller.signal.aborted) return;
          if (overlay) {
            generated.push(overlay);
          } else {
            const matches = filing.jurisdictions.filter((item) => item.settings.formKind === kind);
            if (!matches.length) generated.push({ id: kind, name, error: "PDF generation is not connected for this jurisdiction." });
            for (const { settings } of matches) {
              const output = data.forms.find((file: GeneratedTaxPdf) => file.id === settings.id);
              generated.push({ id: settings.id, name: settings.name, pdf: output?.pdf, error: output?.error });
            }
          }
          if (testReport) {
            setFiles([...generated]);
            setCompleted(index + 1);
            onProgress?.(index + 1);
          }
        }
        const missing = overlays && testReport
          ? overlays.uncoveredActivity(filing.unassigned, testReport, generated)
          : filing.unassigned;
        if (missing.length && generated.length) generated[0] = { ...generated[0], incompleteCoverage: true };
        setFiles([...generated]);
        setUnassigned(missing);
        onGenerated(generated);
      } catch (err) {
        if (!controller.signal.aborted) setError(err instanceof Error ? err.message : "Unable to generate tax PDFs.");
      } finally {
        if (!controller.signal.aborted) {
          setBusy(false);
          onProgress?.(null);
        }
      }
    }
    void generate();
    return () => controller.abort();
  }, [month, year, monthsLate, onGenerated, onProgress, testReport]);

  function openPdf(file: GeneratedTaxPdf) {
    if (!file.pdf) return;
    const bytes = Uint8Array.from(atob(file.pdf), (character) => character.charCodeAt(0));
    const url = URL.createObjectURL(new Blob([bytes], { type: "application/pdf" }));
    const link = document.createElement("a");
    link.href = url;
    if (testReport) {
      link.target = "_blank";
      link.rel = "noopener noreferrer";
    } else {
      link.download = `${file.name}-${year}-${month.padStart(2, "0")}.pdf`;
    }
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), testReport ? 60_000 : 1000);
  }

  return (
    <section className={testReport ? "tax-test-pdfs screen-controls" : "editor-panel screen-controls"} aria-label={testReport ? "Tax PDFs" : undefined}>
      {!testReport && <h2>Tax PDFs</h2>}
      {busy && !testReport && <p role="status">Generating PDFs…</p>}
      {error && <p role="alert">{error}</p>}
      {unassigned.length > 0 && <p role="alert">Check PDF coverage for {unassigned.map(({ property }) => property).join(", ")}.</p>}
      {!busy && !error && files.length === 0 && <p>No tax PDFs are available for this period.</p>}
      <div className={testReport ? "tax-test-pdf-list" : "tax-summary-contents"}>
      {files.map((file) => (
        <div key={file.id} className="tax-pdf-status">
          {file.pdf && !file.draftReason
            ? <Check aria-label="PDF generated" color="#177245" size={20} />
            : <span title={file.draftReason || file.error || "PDF unavailable."} tabIndex={0} aria-label={file.draftReason || file.error || "PDF unavailable."}>
                <X aria-hidden="true" color="#a62725" size={20} />
              </span>}
          {file.pdf ? (
            <button className="secondary-action" type="button" onClick={() => openPdf(file)}>
              <Download size={16} />
              {file.name}{(file.draftReason || file.id.startsWith("uploaded-")) ? " draft PDF" : " PDF"}
            </button>
          ) : <span title={file.error || "PDF unavailable."}>{file.name}{testReport && file.error ? ` — ${file.error}` : ""}</span>}
          {testReport && file.draftReason && <small>{file.draftReason}</small>}
        </div>
      ))}
      {testReport && taxPdfChoices.slice(completed).map(({ id, name }) => (
        <button key={id} className="secondary-action" type="button" disabled>{name} PDF</button>
      ))}
      </div>
    </section>
  );
}

"use client";

import { useEffect, useState } from "react";
import { Check, Download, X } from "lucide-react";

export type GeneratedTaxPdf = { id: string; name: string; pdf?: string; error?: string };

type Filing = {
  jurisdictions: Array<{ settings: { id: string; name: string; formKind: string }; active: boolean }>;
  unassigned: Array<{ property: string; amountToReport: number }>;
};

export function TaxFormsPanel({ month, year, monthsLate, onGenerated }: {
  month: string; year: string; monthsLate: string;
  onGenerated: (files: GeneratedTaxPdf[]) => void;
}) {
  const [files, setFiles] = useState<GeneratedTaxPdf[]>([]);
  const [unassigned, setUnassigned] = useState<Filing["unassigned"]>([]);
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
        const expected = [
          ["georgetown", "Georgetown County"],
          ["surfside", "Surfside Beach"],
          ["horry", "Horry County"],
          ["myrtle", "Myrtle Beach"],
          ["north-myrtle", "North Myrtle Beach"]
        ];
        const generated = expected.flatMap(([kind, name]) => {
          const matches = filing.jurisdictions.filter((item) => item.settings.formKind === kind);
          if (!matches.length) return [{ id: kind, name, error: "PDF generation is not connected for this jurisdiction." }] as GeneratedTaxPdf[];
          return matches.map(({ settings }) => {
            const output = data.forms.find((file: GeneratedTaxPdf) => file.id === settings.id);
            return { id: settings.id, name: settings.name, pdf: output?.pdf, error: output?.error };
          });
        });
        setFiles(generated);
        setUnassigned(filing.unassigned);
        onGenerated(generated);
      } catch (err) {
        if (!controller.signal.aborted) setError(err instanceof Error ? err.message : "Unable to generate tax PDFs.");
      } finally {
        if (!controller.signal.aborted) setBusy(false);
      }
    }
    void generate();
    return () => controller.abort();
  }, [month, year, monthsLate, onGenerated]);

  function openPdf(file: GeneratedTaxPdf) {
    if (!file.pdf) return;
    const bytes = Uint8Array.from(atob(file.pdf), (character) => character.charCodeAt(0));
    const url = URL.createObjectURL(new Blob([bytes], { type: "application/pdf" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `${file.name}-${year}-${month.padStart(2, "0")}.pdf`;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return (
    <section className="editor-panel screen-controls">
      <h2>Tax PDFs</h2>
      {busy && <p role="status">Generating PDFs…</p>}
      {error && <p role="alert">{error}</p>}
      {unassigned.length > 0 && <p role="alert">No PDF generated for {unassigned.map(({ property }) => property).join(", ")}.</p>}
      {!busy && !error && files.length === 0 && <p>No tax PDFs are available for this period.</p>}
      {files.map((file) => (
        <div key={file.id} className="tax-pdf-status">
          {file.pdf
            ? <Check aria-label="PDF generated" color="#177245" size={20} />
            : <span title={file.error || "PDF unavailable."} tabIndex={0} aria-label={file.error || "PDF unavailable."}>
                <X aria-hidden="true" color="#a62725" size={20} />
              </span>}
          {file.pdf ? (
            <button className="secondary-action" type="button" onClick={() => openPdf(file)}>
              <Download size={16} />
              {file.name}{file.id.startsWith("uploaded-") ? " draft PDF" : " PDF"}
            </button>
          ) : <span title={file.error || "PDF unavailable."}>{file.name}</span>}
        </div>
      ))}
    </section>
  );
}

"use client";

import { useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import type { PDFDocumentProxy } from "pdfjs-dist";

type Preview = { kind: "image"; url: string } | { kind: "pdf"; document: PDFDocumentProxy } | { kind: "external" };

export function OwnerInvoicePreview({ url }: { url: string }) {
  const [preview, setPreview] = useState<Preview>();
  const [pageNumber, setPageNumber] = useState(1);
  const [failed, setFailed] = useState(false);
  const canvas = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const controller = new AbortController();
    let release: (() => void) | undefined;

    async function load() {
      const response = await fetch(url, { signal: controller.signal });
      if (!response.ok) throw new Error("Invoice unavailable");
      const file = await response.blob();
      if (controller.signal.aborted) return;
      if (/^image\/(jpeg|png|webp)$/i.test(file.type)) {
        const imageUrl = URL.createObjectURL(file);
        release = () => URL.revokeObjectURL(imageUrl);
        setPreview({ kind: "image", url: imageUrl });
        return;
      }
      if (file.type !== "application/pdf") throw new Error("Unsupported invoice format");
      const pdfjs = await import("pdfjs-dist");
      if (controller.signal.aborted) return;
      pdfjs.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/build/pdf.worker.min.mjs", import.meta.url).toString();
      const data = await file.arrayBuffer();
      if (controller.signal.aborted) return;
      const task = pdfjs.getDocument({ data, isEvalSupported: false, enableXfa: false });
      release = () => { void task.destroy().catch(() => undefined); };
      const document = await task.promise;
      if (!controller.signal.aborted) setPreview({ kind: "pdf", document });
    }

    void load().catch(() => {
      if (!controller.signal.aborted) setPreview({ kind: "external" });
    });
    return () => { controller.abort(); release?.(); };
  }, [url]);

  useEffect(() => {
    if (preview?.kind !== "pdf") return;
    let cancelled = false;
    let cancelRender: (() => void) | undefined;
    setFailed(false);
    void preview.document.getPage(pageNumber).then((page) => {
      const target = canvas.current;
      if (cancelled || !target) return;
      const viewport = page.getViewport({ scale: 1 });
      const scaled = page.getViewport({ scale: 1800 / Math.max(viewport.width, viewport.height) });
      target.width = Math.ceil(scaled.width);
      target.height = Math.ceil(scaled.height);
      const task = page.render({ canvas: target, viewport: scaled });
      cancelRender = () => task.cancel();
      return task.promise;
    }).catch(() => { if (!cancelled) setFailed(true); });
    return () => { cancelled = true; cancelRender?.(); };
  }, [pageNumber, preview]);

  return <div className="owner-invoice-preview">
    <div className="owner-invoice-page">
      {!preview && <p role="status">Loading invoice…</p>}
      {preview?.kind === "image" && <img src={preview.url} alt="Invoice preview" />}
      {preview?.kind === "pdf" && <canvas key={pageNumber} ref={canvas} role="img" aria-label={`Invoice page ${pageNumber}`} hidden={failed} />}
      {(preview?.kind === "external" || failed) && <p>Use Open in new tab to view this invoice.</p>}
    </div>
    {preview?.kind === "pdf" && preview.document.numPages > 1 && <div className="owner-invoice-page-controls">
      <button type="button" className="icon-button" aria-label="Previous page" disabled={pageNumber <= 1}
        onClick={() => setPageNumber(pageNumber - 1)}><ChevronLeft size={16} /></button>
      <span aria-live="polite">Page {pageNumber} of {preview.document.numPages}</span>
      <button type="button" className="icon-button" aria-label="Next page" disabled={pageNumber >= preview.document.numPages}
        onClick={() => setPageNumber(pageNumber + 1)}><ChevronRight size={16} /></button>
    </div>}
  </div>;
}

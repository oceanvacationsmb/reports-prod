export async function readCloseoutPdf(response: Response) {
  if (!response.ok) {
    const type = response.headers.get("content-type") || "";
    const message = type.includes("application/json") ? (await response.json()).error
      : type.includes("text/plain") ? await response.text() : "";
    throw new Error(message || `Unable to prepare the PDF (HTTP ${response.status}). Please try again.`);
  }
  const pdf = await response.blob();
  if (await pdf.slice(0, 5).text() !== "%PDF-") {
    throw new Error("The server did not return a PDF. Refresh Closeouts and try again.");
  }
  return pdf;
}

// Keep the local tax forms out of the server request and response size limits.
export async function combineCloseout(taxes: Blob, owners: Blob, title: string) {
  const { PDFDocument } = await import("pdf-lib");
  const packet = await PDFDocument.create();
  packet.setTitle(title);
  for (const file of [taxes, owners]) {
    const source = await PDFDocument.load(await file.arrayBuffer());
    if (!source.getPageCount()) throw new Error("A closeout section has no pages. No packet was generated.");
    for (const page of await packet.copyPages(source, source.getPageIndices())) packet.addPage(page);
  }
  return new Blob([new Uint8Array(await packet.save())], { type: "application/pdf" });
}

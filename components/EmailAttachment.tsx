"use client";

import { Mail } from "lucide-react";
import { useState } from "react";

export function EmailAttachment({ url, filename, subject }: { url: string; filename: string; subject: string }) {
  const [file, setFile] = useState<File>();
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [manual, setManual] = useState(false);

  async function email() {
    setBusy(true);
    setNotice("");
    try {
      let attachment = file;
      if (!attachment) {
        const response = await fetch(url, { cache: "no-store" });
        if (!response.ok) throw new Error("Attachment unavailable");
        const name = response.headers.get("Content-Disposition")?.match(/filename="([^"]+)"/i)?.[1] || filename;
        const blob = await response.blob();
        attachment = new File([blob], name, { type: blob.type });
        setFile(attachment);
      }

      if (navigator.canShare?.({ files: [attachment] }) && navigator.share) {
        if (navigator.userActivation && !navigator.userActivation.isActive) {
          setNotice("Attachment ready. Select Email again, then choose your email app.");
          return;
        }
        await navigator.share({ files: [attachment], title: subject });
        return;
      }

      const objectUrl = URL.createObjectURL(attachment);
      const download = document.createElement("a");
      download.href = objectUrl;
      download.download = attachment.name;
      document.body.append(download);
      download.click();
      download.remove();
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 30000);
      setManual(true);
      setNotice("Attach the downloaded file in your email app.");
    } catch (error) {
      if (error instanceof Error && error.name === "AbortError") return;
      if (error instanceof Error && error.name === "NotAllowedError" && !file) {
        setNotice("Attachment ready. Select Email again to choose your email app.");
      } else setNotice("Could not share the attachment. You can download it and attach it in your email app.");
    } finally {
      setBusy(false);
    }
  }

  return <div className="owner-email-attachment">
    <button type="button" className="icon-button" disabled={busy} aria-label="Email attachment" title="Email attachment"
      onClick={() => void email()}><Mail size={20} /></button>
    {notice && <div className="owner-email-notice" role="status">
      {notice} {manual && <a href={`mailto:?subject=${encodeURIComponent(subject)}`}>Open email app</a>}
    </div>}
  </div>;
}

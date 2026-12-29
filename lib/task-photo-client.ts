export type TaskPhoto = { name: string; dataUrl: string };

export async function prepareTaskPhotos(files: File[]): Promise<TaskPhoto[]> {
  if (files.length > 6) throw new Error("Choose up to 6 pictures per task.");
  const result: TaskPhoto[] = [];
  for (const file of files) {
    if (!file.type.startsWith("image/") || file.size > 25_000_000) throw new Error("Choose image files smaller than 25 MB.");
    let bitmap: ImageBitmap;
    try { bitmap = await createImageBitmap(file, { imageOrientation: "from-image" }); }
    catch { throw new Error(`Could not open ${file.name}. Use a JPEG, PNG or WebP picture.`); }
    try {
      const canvas = document.createElement("canvas"), context = canvas.getContext("2d");
      if (!context) throw new Error("Picture processing is unavailable in this browser.");
      let size = Math.min(1200, Math.max(bitmap.width, bitmap.height)), dataUrl = "";
      for (let attempt = 0; attempt < 12; attempt++) {
        const scale = size / Math.max(bitmap.width, bitmap.height);
        canvas.width = Math.max(1, Math.round(bitmap.width * scale)); canvas.height = Math.max(1, Math.round(bitmap.height * scale));
        context.fillStyle = "#ffffff"; context.fillRect(0, 0, canvas.width, canvas.height);
        context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
        dataUrl = canvas.toDataURL("image/jpeg", 0.75);
        if (dataUrl.length <= 60_000) break;
        size *= 0.8;
      }
      if (dataUrl.length > 60_000) throw new Error(`Picture ${file.name} is too large. Choose a smaller image.`);
      result.push({ name: `${file.name.replace(/\.[^.]+$/, "").slice(0, 190)}.jpg`, dataUrl });
    } finally { bitmap.close(); }
  }
  return result;
}

function withoutControls(value: string): string {
  let cleaned = "";
  for (const character of value) {
    const code = character.charCodeAt(0);
    if (code >= 32 && code !== 127) {
      cleaned += character;
    }
  }
  return cleaned;
}

export function safeOriginalFilename(name: string): string {
  const base = name.replace(/\\/g, "/").split("/").pop() ?? "";
  const cleaned = withoutControls(base).trim().slice(0, 200);
  return cleaned || "document.pdf";
}

export function titleFromFilename(filename: string): string {
  const stem = filename.replace(/\.pdf$/i, "").trim();
  return (stem || "Untitled document").slice(0, 200);
}

export function objectKey(documentId: string, versionId: string): string {
  return `documents/${documentId}/${versionId}.pdf`;
}

export function contentDisposition(fileName: string): string {
  let ascii = "";
  for (const character of fileName) {
    const code = character.charCodeAt(0);
    ascii += code >= 32 && code <= 126 && character !== '"' && character !== "\\" ? character : "_";
  }
  return `attachment; filename="${ascii || "document.pdf"}"`;
}

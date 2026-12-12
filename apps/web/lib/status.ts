import type { DocumentVersionStatusName, IngestionStatusName } from "@virallens/shared";

export type LibraryPhase = "uploading" | "stored" | "processing" | "searchable" | "failed" | "upload-failed";

type StatusInput = {
  status: DocumentVersionStatusName;
  searchable: boolean;
  ingestionStatus: IngestionStatusName;
};

export function libraryPhase(document: StatusInput): LibraryPhase {
  if (document.status === "FAILED") {
    return "upload-failed";
  }
  if (document.status === "PENDING" || document.status === "PROCESSING") {
    return "uploading";
  }
  if (document.searchable) {
    return "searchable";
  }
  if (document.ingestionStatus === "FAILED") {
    return "failed";
  }
  if (document.ingestionStatus === "PENDING" || document.ingestionStatus === "PROCESSING") {
    return "processing";
  }
  return "stored";
}

export function phaseLabel(phase: LibraryPhase): string {
  switch (phase) {
    case "uploading":
      return "Uploading";
    case "stored":
      return "Stored";
    case "processing":
      return "Processing";
    case "searchable":
      return "Ready";
    case "failed":
      return "Processing failed";
    case "upload-failed":
      return "Upload failed";
  }
}

export function phaseDetail(phase: LibraryPhase): string {
  switch (phase) {
    case "uploading":
      return "The file is still being stored.";
    case "stored":
      return "The file is saved. You can ask questions about it once it is ready.";
    case "processing":
      return "We're reading this document. You can't ask questions about it yet.";
    case "searchable":
      return "Ready for questions and citations.";
    case "failed":
      return "The file is saved, but we couldn't finish reading it. You can't ask questions about it yet.";
    case "upload-failed":
      return "The file was not stored.";
  }
}

export function phaseBadgeClass(phase: LibraryPhase): string {
  switch (phase) {
    case "searchable":
      return "bg-success-soft text-success";
    case "processing":
    case "uploading":
      return "bg-warning-soft text-warning";
    case "failed":
    case "upload-failed":
      return "bg-danger-soft text-danger";
    case "stored":
      return "bg-paper text-ink ring-1 ring-line";
  }
}

export function isProcessing(document: StatusInput): boolean {
  const phase = libraryPhase(document);
  return phase === "uploading" || phase === "processing";
}

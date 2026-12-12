export type DocumentVersionStatusName =
  | "PENDING"
  | "PROCESSING"
  | "READY"
  | "FAILED"
  | "SUPERSEDED";

export type IngestionStatusName = "PENDING" | "PROCESSING" | "READY" | "FAILED" | "NONE";

export type DocumentSummary = {
  id: string;
  title: string;
  originalFilename: string;
  mimeType: string;
  fileSize: number;
  status: DocumentVersionStatusName;
  activeVersionNumber: number | null;
  searchable: boolean;
  ingestionStatus: IngestionStatusName;
  ingestionError: string | null;
  ingestionJobId: string | null;
  createdAt: string;
  updatedAt: string;
};

export type DocumentVersion = {
  id: string;
  versionNumber: number;
  originalFilename: string;
  mimeType: string;
  fileSize: number;
  status: DocumentVersionStatusName;
  isActive: boolean;
  ingestionStatus: IngestionStatusName;
  ingestionError: string | null;
  ingestionJobId: string | null;
  uploadedAt: string | null;
  failureReason: string | null;
  createdAt: string;
};

export type DocumentDetail = DocumentSummary & {
  versions: DocumentVersion[];
};

export type DocumentListResponse = {
  documents: DocumentSummary[];
};

export type DocumentResponse = {
  document: DocumentDetail;
};

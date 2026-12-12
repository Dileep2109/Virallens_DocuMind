export type CollectionSummary = {
  id: string;
  name: string;
  documentCount: number;
  createdAt: string;
  updatedAt: string;
};

export type CollectionDocumentSummary = {
  id: string;
  title: string;
  originalFilename: string;
};

export type CollectionDetail = CollectionSummary & {
  documents: CollectionDocumentSummary[];
};

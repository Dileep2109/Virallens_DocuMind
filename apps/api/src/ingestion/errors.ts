export class IngestionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "IngestionError";
  }
}

export function publicIngestionMessage(error: unknown): string {
  if (error instanceof IngestionError) {
    return error.message;
  }
  return "The document could not be processed.";
}

export type StoredObject = {
  key: string;
  body: Buffer;
  contentType: string;
};

export interface ObjectStorage {
  putObject(object: StoredObject): Promise<void>;
  getObject(key: string): Promise<Buffer>;
  deleteObject(key: string): Promise<void>;
}

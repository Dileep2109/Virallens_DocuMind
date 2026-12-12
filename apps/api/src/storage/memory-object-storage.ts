import type { ObjectStorage, StoredObject } from "./object-storage.js";

export class MemoryObjectStorage implements ObjectStorage {
  readonly objects = new Map<string, Buffer>();
  failPuts = 0;
  failAllDeletes = false;
  failGets = false;
  lastReadKey: string | null = null;

  async putObject(object: StoredObject): Promise<void> {
    if (this.failPuts > 0) {
      this.failPuts -= 1;
      throw new Error("storage put failed");
    }
    this.objects.set(object.key, Buffer.from(object.body));
  }

  async getObject(key: string): Promise<Buffer> {
    if (this.failGets) {
      throw new Error("storage get failed");
    }
    const body = this.objects.get(key);
    if (!body) {
      throw new Error("storage object missing");
    }
    this.lastReadKey = key;
    return Buffer.from(body);
  }

  async deleteObject(key: string): Promise<void> {
    if (this.failAllDeletes) {
      throw new Error("storage delete failed");
    }
    this.objects.delete(key);
  }
}

const header = Buffer.from("%PDF-");
const trailer = Buffer.from("%%EOF");

function headerOffset(bytes: Buffer): number {
  const window = bytes.subarray(0, Math.min(bytes.length, 1024));
  for (let index = 0; index < window.length; index += 1) {
    const byte = window[index];
    if (byte === 0x20 || byte === 0x09 || byte === 0x0a || byte === 0x0d || byte === 0x00) {
      continue;
    }
    return window.subarray(index, index + header.length).equals(header) ? index : -1;
  }
  return -1;
}

export function isPdf(bytes: Buffer): boolean {
  if (bytes.length < header.length + trailer.length) {
    return false;
  }
  if (headerOffset(bytes) < 0) {
    return false;
  }
  const tailStart = Math.max(0, bytes.length - 2048);
  return bytes.subarray(tailStart).includes(trailer);
}

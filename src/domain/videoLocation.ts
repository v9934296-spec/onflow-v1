/**
 * Strip GPS / location atoms from MP4 and QuickTime bytes.
 * Domain-only: no filesystem. The store reads and writes the owned copy.
 */

const LOCATION_BOXES = new Set(["©xyz", "loci", "gps ", "GPS "]);
const CONTAINER_BOXES = new Set([
  "moov", "trak", "mdia", "minf", "stbl", "udta", "edts", "dinf", "moof", "traf", "mvex", "meco", "mere",
]);
const ISO6709 = /[+-]\d{2,3}\.\d+[+-]\d{2,3}\.\d+(?:[+-]\d+(?:\.\d+)?)?\//g;

export function stripLocationMetadata(data: Uint8Array): Uint8Array {
  if (data.byteLength < 8) return data;
  try {
    const rewritten = rewriteBoxes(data);
    return redactIso6709(rewritten);
  } catch {
    return data;
  }
}

export function locationMetadataPresent(data: Uint8Array): boolean {
  const text = decodeLatin1(data);
  return text.includes("©xyz") ||
    text.includes("com.apple.quicktime.location.ISO6709") ||
    /[+-]\d{2,3}\.\d+[+-]\d{2,3}\.\d+\//.test(text);
}

function rewriteBoxes(data: Uint8Array): Uint8Array {
  const parts: Uint8Array[] = [];
  let offset = 0;
  while (offset + 8 <= data.byteLength) {
    const box = readBox(data, offset);
    if (LOCATION_BOXES.has(box.type)) {
      // Keep the original box size so stco/co64 media offsets stay valid.
      parts.push(freeBox(box.end - offset, box.header));
      offset = box.end;
      continue;
    }
    if (box.type === "meta") {
      const payload = data.subarray(box.payloadStart, box.end);
      const rewritten = payload.byteLength < 4
        ? payload
        : concat([payload.subarray(0, 4), rewriteBoxes(payload.subarray(4))]);
      parts.push(packBox(box.type, rewritten, box.header));
    } else if (CONTAINER_BOXES.has(box.type)) {
      parts.push(packBox(box.type, rewriteBoxes(data.subarray(box.payloadStart, box.end)), box.header));
    } else {
      parts.push(data.subarray(offset, box.end));
    }
    offset = box.end;
  }
  if (offset !== data.byteLength) throw new Error("trailing");
  return concat(parts);
}

function readBox(data: Uint8Array, offset: number): {
  header: number;
  type: string;
  payloadStart: number;
  end: number;
} {
  let size = readU32(data, offset);
  const type = decodeLatin1(data.subarray(offset + 4, offset + 8));
  let header = 8;
  if (size === 1) {
    if (offset + 16 > data.byteLength) throw new Error("truncated");
    size = readU64(data, offset + 8);
    header = 16;
  } else if (size === 0) {
    size = data.byteLength - offset;
  }
  if (size < header || offset + size > data.byteLength) throw new Error("invalid");
  return { header, type, payloadStart: offset + header, end: offset + size };
}

function freeBox(size: number, header: number): Uint8Array {
  const out = new Uint8Array(size);
  if (header === 16) {
    writeU32(out, 0, 1);
    writeType(out, 4, "free");
    writeU64(out, 8, size);
    return out;
  }
  writeU32(out, 0, size);
  writeType(out, 4, "free");
  return out;
}

function packBox(type: string, payload: Uint8Array, header: number): Uint8Array {
  const size = header + payload.byteLength;
  if (header === 16 || size > 0xffffffff) {
    const out = new Uint8Array(16 + payload.byteLength);
    writeU32(out, 0, 1);
    writeType(out, 4, type);
    writeU64(out, 8, 16 + payload.byteLength);
    out.set(payload, 16);
    return out;
  }
  const out = new Uint8Array(size);
  writeU32(out, 0, size);
  writeType(out, 4, type);
  out.set(payload, 8);
  return out;
}

function redactIso6709(data: Uint8Array): Uint8Array {
  const text = decodeLatin1(data);
  if (!text.includes("ISO6709") && !text.includes("©xyz") && !text.includes("loci")) {
    return data;
  }
  ISO6709.lastIndex = 0;
  const redacted = text.replace(ISO6709, (match) => `+${"0".repeat(Math.max(0, match.length - 2))}/`);
  return encodeLatin1(redacted);
}

function concat(parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((sum, part) => sum + part.byteLength, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.byteLength;
  }
  return out;
}

function readU32(data: Uint8Array, offset: number): number {
  return (((data[offset] ?? 0) << 24) | ((data[offset + 1] ?? 0) << 16) | ((data[offset + 2] ?? 0) << 8) | (data[offset + 3] ?? 0)) >>> 0;
}

function readU64(data: Uint8Array, offset: number): number {
  return readU32(data, offset) * 2 ** 32 + readU32(data, offset + 4);
}

function writeU32(data: Uint8Array, offset: number, value: number): void {
  data[offset] = (value >>> 24) & 0xff;
  data[offset + 1] = (value >>> 16) & 0xff;
  data[offset + 2] = (value >>> 8) & 0xff;
  data[offset + 3] = value & 0xff;
}

function writeU64(data: Uint8Array, offset: number, value: number): void {
  writeU32(data, offset, Math.floor(value / 2 ** 32));
  writeU32(data, offset + 4, value >>> 0);
}

function writeType(data: Uint8Array, offset: number, type: string): void {
  for (let i = 0; i < 4; i += 1) data[offset + i] = type.charCodeAt(i) & 0xff;
}

function decodeLatin1(data: Uint8Array): string {
  let out = "";
  for (let i = 0; i < data.byteLength; i += 1) out += String.fromCharCode(data[i] ?? 0);
  return out;
}

function encodeLatin1(text: string): Uint8Array {
  const out = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i += 1) out[i] = text.charCodeAt(i) & 0xff;
  return out;
}

import { describe, expect, it } from "vitest";
import { locationMetadataPresent, stripLocationMetadata } from "../videoLocation";

function box(type: string, payload: Uint8Array): Uint8Array {
  const out = new Uint8Array(8 + payload.byteLength);
  const size = out.byteLength;
  out[0] = (size >>> 24) & 0xff;
  out[1] = (size >>> 16) & 0xff;
  out[2] = (size >>> 8) & 0xff;
  out[3] = size & 0xff;
  for (let i = 0; i < 4; i += 1) out[4 + i] = type.charCodeAt(i);
  out.set(payload, 8);
  return out;
}

function latin1(text: string): Uint8Array {
  const out = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i += 1) out[i] = text.charCodeAt(i);
  return out;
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

function asText(data: Uint8Array): string {
  return Array.from(data, (byte) => String.fromCharCode(byte)).join("");
}

describe("stripLocationMetadata", () => {
  it("removes a QuickTime ©xyz box and keeps neighboring metadata", () => {
    const xyz = box("©xyz", latin1("+37.7749-122.4194/"));
    const name = box("name", latin1("keep-me"));
    const file = concat([box("ftyp", latin1("isom")), box("moov", box("udta", concat([xyz, name])))]);
    const stripped = stripLocationMetadata(file);
    expect(asText(stripped)).not.toContain("+37.7749-122.4194/");
    expect(asText(stripped)).toContain("keep-me");
    expect(stripped.byteLength).toBe(file.byteLength);
    expect(locationMetadataPresent(stripped)).toBe(false);
  });

  it("keeps the media payload at the same offset when moov precedes mdat", () => {
    const xyz = box("©xyz", latin1("+37.7749-122.4194/"));
    const file = concat([
      box("ftyp", latin1("isom")),
      box("moov", box("udta", xyz)),
      box("mdat", latin1("sample-bytes")),
    ]);
    const stripped = stripLocationMetadata(file);
    expect(asText(stripped).indexOf("mdat")).toBe(asText(file).indexOf("mdat"));
    expect(asText(stripped)).toContain("sample-bytes");
    expect(asText(stripped)).not.toContain("+37.7749-122.4194/");
  });

  it("leaves unrecognized bytes unchanged", () => {
    const junk = latin1("not-a-video");
    expect(stripLocationMetadata(junk)).toEqual(junk);
  });
});

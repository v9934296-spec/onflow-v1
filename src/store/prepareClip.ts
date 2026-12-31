import * as FileSystem from "expo-file-system";
import { compressionContract } from "../domain/compression";
import { stripLocationMetadata } from "../domain/videoLocation";

/**
 * Prepare the owned copy before initiate-upload.
 *
 * Location is stripped on this phone. Clips produced by the native encoder
 * (prepareVideo / OnflowVideoModule.swift) already have every metadata track
 * dropped (`writer.metadata = []`), so re-reading them here as Base64 would
 * only risk an out-of-memory kill on large files for zero privacy gain —
 * callers pass `alreadyStripped` for those and this becomes a no-op. The
 * Base64 path remains only for original (non-transcoded) clips, bounded by
 * the upload size ceiling; the server worker strips again before analysis.
 */
export async function prepareOwnedClip(
  localUri: string,
  sizeBytes: number,
  options?: { alreadyStripped?: boolean },
): Promise<{ sizeBytes: number; stripped: boolean }> {
  if (options?.alreadyStripped) return { sizeBytes, stripped: true };
  if (!compressionContract.stripLocation) return { sizeBytes, stripped: false };
  try {
    const encoded = await FileSystem.readAsStringAsync(localUri, {
      encoding: FileSystem.EncodingType.Base64,
    });
    const original = fromBase64(encoded);
    const stripped = stripLocationMetadata(original);
    if (stripped.byteLength === original.byteLength && bytesEqual(stripped, original)) {
      return { sizeBytes: original.byteLength, stripped: false };
    }
    await FileSystem.writeAsStringAsync(localUri, toBase64(stripped), {
      encoding: FileSystem.EncodingType.Base64,
    });
    return { sizeBytes: stripped.byteLength, stripped: true };
  } catch {
    return { sizeBytes, stripped: false };
  }
}

function fromBase64(encoded: string): Uint8Array {
  const binary = globalThis.atob(encoded);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) out[i] = binary.charCodeAt(i);
  return out;
}

function toBase64(data: Uint8Array): string {
  // Chunked so a ceiling-sized clip never builds one giant binary string
  // via per-byte concatenation.
  const CHUNK = 0x8000;
  let binary = "";
  for (let i = 0; i < data.byteLength; i += CHUNK) {
    binary += String.fromCharCode(...data.subarray(i, i + CHUNK));
  }
  return globalThis.btoa(binary);
}

function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.byteLength !== b.byteLength) return false;
  for (let i = 0; i < a.byteLength; i += 1) if (a[i] !== b[i]) return false;
  return true;
}

import * as FileSystem from "expo-file-system";
import { compressionContract } from "../domain/compression";
import { stripLocationMetadata } from "../domain/videoLocation";

/**
 * Prepare the owned copy before initiate-upload.
 *
 * Location is stripped on this phone. A native encoder is still required to
 * close EXP-001; until that measurement exists, the original is kept when it
 * already meets the duration and size ceilings.
 */
export async function prepareOwnedClip(
  localUri: string,
  sizeBytes: number,
): Promise<{ sizeBytes: number; stripped: boolean }> {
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
  let binary = "";
  for (let i = 0; i < data.byteLength; i += 1) binary += String.fromCharCode(data[i]!);
  return globalThis.btoa(binary);
}

function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.byteLength !== b.byteLength) return false;
  for (let i = 0; i < a.byteLength; i += 1) if (a[i] !== b[i]) return false;
  return true;
}

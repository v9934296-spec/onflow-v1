import { requireOptionalNativeModule } from "expo";
import * as FileSystem from "expo-file-system";
import { compressionContract } from "../domain/compression";
import { inspectVideo } from "./inspectVideo";

interface Encoder {
  prepare(uri: string, bitrate: number): Promise<{uri: string; capturedAt?: string}>;
}

export async function prepareVideo(source: string) {
  const encoder = requireOptionalNativeModule<Encoder>("OnflowVideo");
  if (!encoder) throw new Error("Video preparation requires the native client");
  for (const bitrate of [compressionContract.targetBitrateBps, 4_000_000]) {
    const result = await encoder.prepare(source, bitrate);
    if (result.uri === source || !/\/onflow-[a-f0-9-]+\.mp4$/i.test(result.uri)) {
      throw new Error("Unexpected video output");
    }
    const cleanup = () => FileSystem.deleteAsync(result.uri, { idempotent: true });
    let retained = false;
    try {
      const file = await FileSystem.getInfoAsync(result.uri, {size:true});
      if (!file.exists || !file.size) throw new Error("Empty video");
      if (file.size > compressionContract.maxBytes) continue;
      const video = await inspectVideo(result.uri);
      if (!video || video.duration > compressionContract.maxDurationSeconds ||
          Math.max(video.width, video.height) > compressionContract.longEdgePx) {
        throw new Error("Unexpected video format");
      }
      retained = true;
      return { ...result, durationSeconds: video.duration, sizeBytes: file.size, cleanup };
    } finally {
      if (!retained) await cleanup();
    }
  }
  throw new Error("Video still exceeds upload ceiling");
}

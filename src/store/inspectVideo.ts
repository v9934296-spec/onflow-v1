import { createVideoPlayer } from "expo-video";

export interface VideoMetadata {
  duration: number;
  width: number;
  height: number;
}

/** Read the actual local file before initiating, including pre-upgrade outbox rows. */
export async function inspectVideo(uri: string): Promise<VideoMetadata | null> {
  const player = createVideoPlayer(null);
  try {
    return await new Promise<VideoMetadata | null>((resolve) => {
      const timer = setTimeout(() => resolve(null), 15_000);
      const finish = (value: VideoMetadata | null) => {
        clearTimeout(timer);
        resolve(value);
      };
      player.addListener("sourceLoad", ({ duration, availableVideoTracks }) => {
        const size = availableVideoTracks?.[0]?.size;
        if (!size || !Number.isFinite(duration) || duration <= 0 ||
            !Number.isInteger(size.width) || !Number.isInteger(size.height) ||
            size.width <= 0 || size.height <= 0) {
          finish(null);
          return;
        }
        finish({ duration, width: size.width, height: size.height });
      });
      player.addListener("statusChange", ({ status }) => {
        if (status === "error") finish(null);
      });
      void player.replaceAsync(uri).catch(() => finish(null));
    });
  } finally {
    player.release();
  }
}

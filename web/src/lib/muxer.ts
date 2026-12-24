import { FFmpeg } from "@ffmpeg/ffmpeg";
import { toBlobURL } from "@ffmpeg/util";

const CORE_VERSION = "0.12.10";
const CDN_BASES = [
  `https://cdn.jsdelivr.net/npm/@ffmpeg/core@${CORE_VERSION}/dist/esm`,
  `https://unpkg.com/@ffmpeg/core@${CORE_VERSION}/dist/esm`,
];

export interface MediaTags {
  title?: string;
  artist?: string;
  coverBytes?: Uint8Array | null;
}

let ffmpegInstance: FFmpeg | null = null;
let loadPromise: Promise<FFmpeg> | null = null;
let jobChain: Promise<unknown> = Promise.resolve();

async function loadFFmpeg(onStatus?: (msg: string) => void): Promise<FFmpeg> {
  if (ffmpegInstance?.loaded) return ffmpegInstance;
  if (loadPromise) return loadPromise;

  loadPromise = (async () => {
    const ff = new FFmpeg();
    let lastError: unknown;

    for (const base of CDN_BASES) {
      try {
        onStatus?.("Loading local FFmpeg engine (cached once)…");
        const coreURL = await toBlobURL(`${base}/ffmpeg-core.js`, "text/javascript");
        const wasmURL = await toBlobURL(`${base}/ffmpeg-core.wasm`, "application/wasm");
        await ff.load({ coreURL, wasmURL });
        ffmpegInstance = ff;
        return ff;
      } catch (err) {
        lastError = err;
      }
    }

    loadPromise = null;
    throw new Error(
      `Failed to load local FFmpeg engine: ${lastError instanceof Error ? lastError.message : String(lastError)}`
    );
  })();

  return loadPromise;
}

/**
 * Quietly pre-warms FFmpeg WASM in the background as soon as a video preview loads
 * so muxing starts instantaneously with zero stall at 95%.
 */
export function preloadFFmpeg(): void {
  if (ffmpegInstance?.loaded || loadPromise) return;
  void loadFFmpeg().catch(() => {});
}

function enqueue<T>(task: () => Promise<T>): Promise<T> {
  const next = jobChain.then(task, task);
  jobChain = next.catch(() => {});
  return next;
}

function metadataArgs(tags?: MediaTags): string[] {
  const out: string[] = [];
  if (tags?.title) out.push("-metadata", `title=${tags.title}`);
  if (tags?.artist) out.push("-metadata", `artist=${tags.artist}`);
  return out;
}

/**
 * Remuxes separate video + audio streams (MP4/TS/fMP4 + AAC/M4A/WebM) into a
 * single playable MP4 or WebM with zero re-encoding (-c copy).
 */
export function muxVideoAndAudio(
  videoBytes: Uint8Array,
  audioBytes: Uint8Array,
  container: "mp4" | "webm",
  onStatus?: (msg: string) => void,
  exts?: { videoExt?: string; audioExt?: string },
  tags?: MediaTags
): Promise<Uint8Array> {
  return enqueue(async () => {
    const ff = await loadFFmpeg(onStatus);
    onStatus?.("Finishing video…");

    const vExt = exts?.videoExt || (container === "webm" ? "webm" : "mp4");
    const aExt = exts?.audioExt || (container === "webm" ? "webm" : "m4a");
    const vName = `in_video.${vExt}`;
    const aName = `in_audio.${aExt}`;
    const outName = container === "webm" ? "out.webm" : "out.mp4";

    try {
      await ff.writeFile(vName, videoBytes);
      await ff.writeFile(aName, audioBytes);

      const args = ["-i", vName, "-i", aName, "-c", "copy", "-map", "0:v:0", "-map", "1:a:0"];
      if (container === "mp4" && aExt === "aac") {
        args.push("-bsf:a", "aac_adtstoasc");
      }
      args.push(...metadataArgs(tags));
      if (container === "mp4") {
        args.push("-movflags", "+faststart");
      }
      args.push(outName);

      const exitCode = await ff.exec(args);
      if (exitCode !== 0) {
        throw new Error(`FFmpeg mux exited with code ${exitCode}`);
      }

      const data = await ff.readFile(outName);
      return data instanceof Uint8Array ? data : new Uint8Array(data as unknown as ArrayBuffer);
    } finally {
      await Promise.allSettled([
        ff.deleteFile(vName),
        ff.deleteFile(aName),
        ff.deleteFile(outName),
      ]);
    }
  });
}

/**
 * Packages raw ADTS AAC or M4A into a tagged M4A file (with title, artist & cover art).
 */
export function packageAudioToM4a(
  audioBytes: Uint8Array,
  inputExt: string,
  onStatus?: (msg: string) => void,
  tags?: MediaTags
): Promise<Uint8Array> {
  if (inputExt === "m4a" && !tags?.title && !tags?.artist && !tags?.coverBytes) {
    return Promise.resolve(audioBytes);
  }
  return enqueue(async () => {
    const ff = await loadFFmpeg(onStatus);
    onStatus?.("Finishing audio…");

    const inName = `in_audio.${inputExt}`;
    const coverName = "cover.jpg";
    const outName = "out.m4a";
    const hasCover = Boolean(tags?.coverBytes && tags.coverBytes.byteLength > 200);

    try {
      await ff.writeFile(inName, audioBytes);
      if (hasCover && tags?.coverBytes) {
        await ff.writeFile(coverName, tags.coverBytes);
      }

      // Try with embedded cover art first, fall back cleanly to audio+tags if cover fails
      let exitCode = -1;
      if (hasCover) {
        const argsWithCover = ["-i", inName, "-i", coverName, "-map", "0:a:0", "-map", "1:v:0", "-c:a", "copy", "-c:v", "copy", "-disposition:v:0", "attached_pic"];
        if (inputExt === "aac") argsWithCover.push("-bsf:a", "aac_adtstoasc");
        argsWithCover.push(...metadataArgs(tags), "-movflags", "+faststart", outName);
        exitCode = await ff.exec(argsWithCover);
      }

      if (exitCode !== 0) {
        const args = ["-i", inName, "-vn", "-c:a", "copy"];
        if (inputExt === "aac") args.push("-bsf:a", "aac_adtstoasc");
        args.push(...metadataArgs(tags), "-movflags", "+faststart", outName);
        exitCode = await ff.exec(args);
      }

      if (exitCode !== 0) {
        throw new Error(`FFmpeg audio packaging exited with code ${exitCode}`);
      }
      const data = await ff.readFile(outName);
      return data instanceof Uint8Array ? data : new Uint8Array(data as unknown as ArrayBuffer);
    } finally {
      await Promise.allSettled([
        ff.deleteFile(inName),
        ff.deleteFile(coverName),
        ff.deleteFile(outName),
      ]);
    }
  });
}

/**
 * Transcodes an audio stream to high-quality VBR MP3 with embedded ID3v2.3
 * title, artist, and album cover artwork.
 */
export function transcodeToMp3(
  audioBytes: Uint8Array,
  inputExt: string,
  onStatus?: (msg: string) => void,
  onProgress?: (pct: number) => void,
  tags?: MediaTags
): Promise<Uint8Array> {
  return enqueue(async () => {
    const ff = await loadFFmpeg(onStatus);
    onStatus?.("Saving as MP3…");

    const inName = `in_audio.${inputExt}`;
    const coverName = "cover.jpg";
    const outName = "out.mp3";
    const hasCover = Boolean(tags?.coverBytes && tags.coverBytes.byteLength > 200);

    const progressHandler = ({ progress }: { progress: number }) => {
      if (Number.isFinite(progress)) {
        onProgress?.(Math.min(99, Math.max(0, Math.round(progress * 100))));
      }
    };
    ff.on("progress", progressHandler);

    try {
      await ff.writeFile(inName, audioBytes);
      if (hasCover && tags?.coverBytes) {
        await ff.writeFile(coverName, tags.coverBytes);
      }

      let exitCode = -1;
      if (hasCover) {
        const argsWithCover = [
          "-i", inName,
          "-i", coverName,
          "-map", "0:a:0",
          "-map", "1:v:0",
          "-c:a", "libmp3lame",
          "-q:a", "2",
          "-c:v", "copy",
          "-id3v2_version", "3",
          "-metadata:s:v", "title=Album cover",
          "-metadata:s:v", "comment=Cover (front)",
          ...metadataArgs(tags),
          outName,
        ];
        exitCode = await ff.exec(argsWithCover);
      }

      if (exitCode !== 0) {
        exitCode = await ff.exec([
          "-i", inName,
          "-vn",
          "-c:a", "libmp3lame",
          "-q:a", "2",
          "-id3v2_version", "3",
          ...metadataArgs(tags),
          outName,
        ]);
      }

      if (exitCode !== 0) {
        throw new Error(`FFmpeg MP3 conversion exited with code ${exitCode}`);
      }

      const data = await ff.readFile(outName);
      return data instanceof Uint8Array ? data : new Uint8Array(data as unknown as ArrayBuffer);
    } finally {
      ff.off("progress", progressHandler);
      await Promise.allSettled([
        ff.deleteFile(inName),
        ff.deleteFile(coverName),
        ff.deleteFile(outName),
      ]);
    }
  });
}

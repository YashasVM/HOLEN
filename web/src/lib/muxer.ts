import { FFmpeg } from "@ffmpeg/ffmpeg";
import { toBlobURL } from "@ffmpeg/util";

const CORE_VERSION = "0.12.10";
const CDN_BASES = [
  `https://cdn.jsdelivr.net/npm/@ffmpeg/core@${CORE_VERSION}/dist/esm`,
  `https://unpkg.com/@ffmpeg/core@${CORE_VERSION}/dist/esm`,
];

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

function enqueue<T>(task: () => Promise<T>): Promise<T> {
  const next = jobChain.then(task, task);
  jobChain = next.catch(() => {});
  return next;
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
  exts?: { videoExt?: string; audioExt?: string }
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
 * Packages raw ADTS AAC (from HLS) into a proper M4A container with zero re-encoding.
 */
export function packageAudioToM4a(
  audioBytes: Uint8Array,
  inputExt: string,
  onStatus?: (msg: string) => void
): Promise<Uint8Array> {
  if (inputExt === "m4a") return Promise.resolve(audioBytes);
  return enqueue(async () => {
    const ff = await loadFFmpeg(onStatus);
    onStatus?.("Finishing audio…");

    const inName = `in_audio.${inputExt}`;
    const outName = "out.m4a";

    try {
      await ff.writeFile(inName, audioBytes);
      const args = ["-i", inName, "-vn", "-c:a", "copy"];
      if (inputExt === "aac") args.push("-bsf:a", "aac_adtstoasc");
      args.push("-movflags", "+faststart", outName);

      const exitCode = await ff.exec(args);
      if (exitCode !== 0) {
        throw new Error(`FFmpeg audio packaging exited with code ${exitCode}`);
      }
      const data = await ff.readFile(outName);
      return data instanceof Uint8Array ? data : new Uint8Array(data as unknown as ArrayBuffer);
    } finally {
      await Promise.allSettled([ff.deleteFile(inName), ff.deleteFile(outName)]);
    }
  });
}

/**
 * Transcodes an audio stream to high-quality VBR MP3 locally in the browser.
 */
export function transcodeToMp3(
  audioBytes: Uint8Array,
  inputExt: string,
  onStatus?: (msg: string) => void,
  onProgress?: (pct: number) => void
): Promise<Uint8Array> {
  return enqueue(async () => {
    const ff = await loadFFmpeg(onStatus);
    onStatus?.("Saving as MP3…");

    const inName = `in_audio.${inputExt}`;
    const outName = "out.mp3";

    const progressHandler = ({ progress }: { progress: number }) => {
      if (Number.isFinite(progress)) {
        onProgress?.(Math.min(99, Math.max(0, Math.round(progress * 100))));
      }
    };
    ff.on("progress", progressHandler);

    try {
      await ff.writeFile(inName, audioBytes);
      const exitCode = await ff.exec([
        "-i",
        inName,
        "-vn",
        "-c:a",
        "libmp3lame",
        "-q:a",
        "2",
        outName,
      ]);
      if (exitCode !== 0) {
        throw new Error(`FFmpeg MP3 conversion exited with code ${exitCode}`);
      }

      const data = await ff.readFile(outName);
      return data instanceof Uint8Array ? data : new Uint8Array(data as unknown as ArrayBuffer);
    } finally {
      ff.off("progress", progressHandler);
      await Promise.allSettled([ff.deleteFile(inName), ff.deleteFile(outName)]);
    }
  });
}

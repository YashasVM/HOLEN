import { bridgeFetchBytes, bridgeFetchJson } from "./bridge.ts";
import type { JsonFetcher } from "./youtube.ts";

export interface DownloadProgress {
  loadedBytes: number;
  totalBytes: number;
  speedBytesPerSec: number;
  etaSeconds: number | null;
  percent: number;
}

export interface StreamDownloadSpec {
  url: string;
  contentLength: number;
  isHls?: boolean;
  isAudio?: boolean;
}

export interface DownloadedTrack {
  bytes: Uint8Array;
  ext: "mp4" | "webm" | "ts" | "aac" | "m4a";
}

export type BytesFetcher = (url: string, signal?: AbortSignal) => Promise<Uint8Array>;

const CHUNK_SIZE = 2 * 1024 * 1024;
const CONCURRENCY = 6;
const MAX_RETRIES = 3;

function appendRangeQuery(url: string, start: number, end: number): string {
  const sep = url.includes("?") ? "&" : "?";
  return `${url}${sep}range=${start}-${end}`;
}

async function fetchWithRetry(
  url: string,
  fetcher: BytesFetcher,
  signal?: AbortSignal
): Promise<Uint8Array> {
  let lastErr: unknown;
  for (let attempt = 0; attempt < MAX_RETRIES; attempt++) {
    if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
    try {
      return await fetcher(url, signal);
    } catch (err) {
      if (signal?.aborted) throw err;
      lastErr = err;
      await new Promise((r) => setTimeout(r, 300 * Math.pow(2, attempt)));
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error("Chunk download failed");
}

function concatParts(parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((sum, p) => sum + (p?.byteLength || 0), 0);
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    if (!part) continue;
    merged.set(part, offset);
    offset += part.byteLength;
  }
  return merged;
}

/**
 * Downloads an HLS media playlist (.m3u8) with 6-way parallel segment fetching.
 * Handles both MPEG-TS / ADTS-AAC playlists (v3) and fMP4 (#EXT-X-MAP) playlists (v6).
 */
async function downloadHlsTrack(
  spec: StreamDownloadSpec,
  onDelta: (deltaBytes: number) => void,
  signal?: AbortSignal,
  bytesFetcher: BytesFetcher = bridgeFetchBytes,
  textFetcher: JsonFetcher = bridgeFetchJson
): Promise<DownloadedTrack> {
  const raw = await textFetcher(spec.url, { method: "GET" }, signal);
  const text = typeof raw === "string" ? raw : "";
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);

  const mapLine = lines.find((l) => l.startsWith("#EXT-X-MAP:"));
  const mapUri = mapLine?.match(/URI="([^"]+)"/)?.[1];
  const segUrls = lines.filter((l) => l.startsWith("http"));

  if (!segUrls.length) {
    throw new Error("Empty HLS media playlist.");
  }

  const allUrls = mapUri ? [mapUri, ...segUrls] : segUrls;
  const parts = new Array<Uint8Array>(allUrls.length);
  let cursor = 0;

  const worker = async () => {
    while (true) {
      if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
      const idx = cursor++;
      if (idx >= allUrls.length) break;
      const bytes = await fetchWithRetry(allUrls[idx], bytesFetcher, signal);
      parts[idx] = bytes;
      onDelta(bytes.byteLength);
    }
  };

  const workerCount = Math.min(CONCURRENCY, allUrls.length);
  await Promise.all(Array.from({ length: workerCount }, () => worker()));

  const merged = concatParts(parts);
  let ext: DownloadedTrack["ext"] = mapUri ? "mp4" : spec.isAudio ? "aac" : "ts";
  if (!mapUri && merged.byteLength >= 4) {
    // Check magic bytes just in case: 0x47 = MPEG-TS, 'ID3' or 0xFF 0xF_ = ADTS AAC
    if (merged[0] === 0x47) ext = "ts";
    else if ((merged[0] === 0x49 && merged[1] === 0x44 && merged[2] === 0x33) || (merged[0] === 0xff && (merged[1] & 0xf0) === 0xf0)) {
      ext = "aac";
    }
  }
  return { bytes: merged, ext };
}

/**
 * Direct ranged stream downloader (fallback when HLS isn't present).
 */
async function downloadDirectTrack(
  spec: StreamDownloadSpec,
  onDelta: (deltaBytes: number) => void,
  signal?: AbortSignal,
  fetcher: BytesFetcher = bridgeFetchBytes
): Promise<DownloadedTrack> {
  const { url, contentLength } = spec;
  const defaultExt: DownloadedTrack["ext"] = spec.isAudio ? "m4a" : "mp4";

  if (!contentLength || contentLength <= 0) {
    const parts: Uint8Array[] = [];
    let offset = 0;
    while (true) {
      if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
      const chunkUrl = appendRangeQuery(url, offset, offset + CHUNK_SIZE - 1);
      const bytes = await fetchWithRetry(chunkUrl, fetcher, signal);
      if (bytes.byteLength === 0) break;
      parts.push(bytes);
      onDelta(bytes.byteLength);
      offset += bytes.byteLength;
      if (bytes.byteLength < CHUNK_SIZE) break;
    }
    return { bytes: concatParts(parts), ext: defaultExt };
  }

  if (contentLength <= CHUNK_SIZE) {
    const data = await fetchWithRetry(appendRangeQuery(url, 0, contentLength - 1), fetcher, signal);
    onDelta(data.byteLength);
    return { bytes: data, ext: defaultExt };
  }

  const ranges: Array<{ index: number; start: number; end: number }> = [];
  for (let start = 0, index = 0; start < contentLength; start += CHUNK_SIZE, index++) {
    const end = Math.min(start + CHUNK_SIZE - 1, contentLength - 1);
    ranges.push({ index, start, end });
  }

  const parts = new Array<Uint8Array>(ranges.length);
  let cursor = 0;

  const worker = async () => {
    while (true) {
      if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
      const current = cursor++;
      if (current >= ranges.length) break;
      const { index, start, end } = ranges[current];
      const bytes = await fetchWithRetry(appendRangeQuery(url, start, end), fetcher, signal);
      parts[index] = bytes;
      onDelta(bytes.byteLength);
    }
  };

  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, ranges.length) }, () => worker()));
  return { bytes: concatParts(parts), ext: defaultExt };
}

/**
 * Downloads 1 or 2 streams (HLS or direct ranged) concurrently with unified
 * smoothed speed, percent, and ETA reporting.
 */
export async function downloadStreamsConcurrently(
  streams: StreamDownloadSpec[],
  onProgress: (p: DownloadProgress) => void,
  signal?: AbortSignal,
  bytesFetcher: BytesFetcher = bridgeFetchBytes,
  textFetcher: JsonFetcher = bridgeFetchJson
): Promise<DownloadedTrack[]> {
  const totalBytes = streams.reduce((acc, s) => acc + (s.contentLength || 0), 0);
  let loadedBytes = 0;
  const startedAt = performance.now();
  let lastEmitAt = 0;

  const samples: Array<{ t: number; b: number }> = [{ t: startedAt, b: 0 }];

  const report = (force = false) => {
    const now = performance.now();
    if (!force && now - lastEmitAt < 120) return;
    lastEmitAt = now;

    samples.push({ t: now, b: loadedBytes });
    while (samples.length > 2 && now - samples[0].t > 2500) {
      samples.shift();
    }

    const dt = (now - samples[0].t) / 1000;
    const db = loadedBytes - samples[0].b;
    const speedBytesPerSec = dt > 0.1 ? db / dt : 0;
    const effectiveTotal = Math.max(totalBytes, loadedBytes);
    const remaining = Math.max(0, effectiveTotal - loadedBytes);
    const etaSeconds = speedBytesPerSec > 1024 && effectiveTotal > 0 ? remaining / speedBytesPerSec : null;
    const percent = effectiveTotal > 0 ? Math.min(99, Math.round((loadedBytes / effectiveTotal) * 100)) : 0;

    onProgress({ loadedBytes, totalBytes: effectiveTotal, speedBytesPerSec, etaSeconds, percent });
  };

  const results = await Promise.all(
    streams.map((s) => {
      const onDelta = (delta: number) => {
        loadedBytes += delta;
        report(false);
      };
      return s.isHls
        ? downloadHlsTrack(s, onDelta, signal, bytesFetcher, textFetcher)
        : downloadDirectTrack(s, onDelta, signal, bytesFetcher);
    })
  );

  report(true);
  return results;
}

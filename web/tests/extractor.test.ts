import assert from "node:assert/strict";
import {
  extractPlaylistId,
  extractVideoId,
  fetchPlaylistMetadata,
  fetchVideoMetadata,
  type JsonFetcher,
} from "../src/lib/youtube.ts";
import { downloadStreamsConcurrently } from "../src/lib/downloader.ts";

const nodeJsonFetcher: JsonFetcher = async (url, options = {}) => {
  const res = await fetch(url, {
    method: options.method || "GET",
    headers: options.headers || {},
    body: options.body ? JSON.stringify(options.body) : undefined,
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const text = await res.text();
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
};

const nodeBytesFetcher = async (url: string, signal?: AbortSignal) => {
  const res = await fetch(url, { signal });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return new Uint8Array(await res.arrayBuffer());
};

async function run() {
  // 1. URL parsers
  assert.equal(extractVideoId("https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=42s"), "dQw4w9WgXcQ");
  assert.equal(extractVideoId("https://youtu.be/aqz-KE-bpKQ?si=abc"), "aqz-KE-bpKQ");
  assert.equal(extractVideoId("https://www.youtube.com/shorts/LXb3EKWsInQ"), "LXb3EKWsInQ");
  assert.equal(extractPlaylistId("https://www.youtube.com/playlist?list=PL4fGSI1pDJn6puJdseH2Rt9sMvt9E2M4i"), "PL4fGSI1pDJn6puJdseH2Rt9sMvt9E2M4i");
  console.log("✓ URL & playlist ID parsers passed");

  // 2. Live video metadata & option selection
  const meta = await fetchVideoMetadata("https://www.youtube.com/watch?v=dQw4w9WgXcQ", nodeJsonFetcher);
  assert.ok(meta.title.length > 0, "Expected video title");
  assert.ok(meta.formats.length > 10, `Expected >10 formats, got ${meta.formats.length}`);
  const opt1080 = meta.options.find((o) => o.id === "1080p");
  const optAudio = meta.options.find((o) => o.id === "audio");
  assert.ok(opt1080?.available && opt1080.videoStream && opt1080.audioStream, "1080p option should have video + audio");
  assert.ok(optAudio?.available && optAudio.audioStream, "Audio option should be available");
  console.log(`✓ Video extraction passed: "${meta.title}" (${meta.formats.length} streams, 1080p=${opt1080.detail})`);

  // 2b. Live music / Mix URL that previously triggered LOGIN_REQUIRED without visitorData
  const metaMix = await fetchVideoMetadata("https://www.youtube.com/watch?v=a4tdS3IB294&list=RDBcQnHzrc24Y&index=3", nodeJsonFetcher);
  assert.ok(metaMix.title.length > 0 && metaMix.formats.length > 10, "Expected formats for Mix music video");
  console.log(`✓ Music/Mix video passed: "${metaMix.title}" (${metaMix.formats.length} streams)`);

  // 3. Live playlist extraction
  const pl = await fetchPlaylistMetadata("PL4fGSI1pDJn6puJdseH2Rt9sMvt9E2M4i", nodeJsonFetcher);
  assert.ok(pl.entries.length >= 10, `Expected >=10 playlist entries, got ${pl.entries.length}`);
  console.log(`✓ Playlist extraction passed: "${pl.title}" (${pl.entries.length} entries)`);

  // 4. Live parallel HLS download verification (audio track of user's music/Mix video)
  const mixAudio = metaMix.options.find((o) => o.id === "audio")?.audioStream;
  assert.ok(mixAudio?.isHls, "Expected VISIONOS HLS audio track");
  const [downloaded] = await downloadStreamsConcurrently(
    [{ url: mixAudio.url, contentLength: mixAudio.contentLength, isHls: mixAudio.isHls, isAudio: true }],
    () => {},
    undefined,
    nodeBytesFetcher,
    nodeJsonFetcher
  );
  assert.ok(downloaded.bytes.byteLength > 1_000_000, "Expected full >1MB HLS audio download");
  console.log(`✓ Full VISIONOS HLS audio download passed: ${(downloaded.bytes.byteLength / 1024 / 1024).toFixed(2)} MiB (${downloaded.ext})`);
}

run().catch((err) => {
  console.error("TEST FAILED:", err);
  process.exit(1);
});

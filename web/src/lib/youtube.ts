export type FormatPreset = "best" | "1080p" | "720p" | "audio" | "mp3";

export interface StreamFormat {
  itag: number;
  url: string;
  mimeType: string;
  codec: string;
  qualityLabel: string;
  width: number;
  height: number;
  fps: number;
  bitrate: number;
  contentLength: number;
  isVideo: boolean;
  isAudio: boolean;
  isProgressive: boolean;
  isHls?: boolean;
  audioGroupId?: string;
  language?: string;
  languageName?: string;
  isDefaultAudio?: boolean;
}

export interface AudioLanguageOption {
  code: string;
  label: string;
  isDefault: boolean;
}

export interface FormatOption {
  id: FormatPreset;
  label: string;
  detail: string;
  available: boolean;
  estimatedBytes: number | null;
  container: "mp4" | "webm" | "m4a" | "mp3";
  videoStream?: StreamFormat;
  audioStream?: StreamFormat;
}

export interface VideoMetadata {
  videoId: string;
  title: string;
  uploader: string;
  duration: number;
  thumbnail: string;
  webpageUrl: string;
  formats: StreamFormat[];
  options: FormatOption[];
  audioLanguages: AudioLanguageOption[];
  defaultLanguage: string;
}

export interface PlaylistEntry {
  id: string;
  title: string;
  url: string;
  thumbnail: string;
  durationText: string;
}

export interface PlaylistMetadata {
  playlistId: string;
  title: string;
  uploader: string;
  entries: PlaylistEntry[];
}

export type JsonFetcher = <T = any>(
  url: string,
  options?: { method?: "GET" | "POST"; headers?: Record<string, string>; body?: unknown },
  signal?: AbortSignal
) => Promise<T>;

const VIDEO_ID_RE = /^[A-Za-z0-9_-]{11}$/;

export function extractVideoId(raw: string): string | null {
  const input = raw.trim();
  if (VIDEO_ID_RE.test(input)) return input;
  try {
    const u = new URL(input);
    const v = u.searchParams.get("v");
    if (v && VIDEO_ID_RE.test(v)) return v;
    const host = u.hostname.toLowerCase();
    if (host === "youtu.be" || host.endsWith(".youtu.be")) {
      const seg = u.pathname.replace(/^\/+/, "").split("/")[0];
      if (seg && VIDEO_ID_RE.test(seg)) return seg;
    }
    const pathMatch = u.pathname.match(/^\/(?:shorts|live|embed|v)\/([A-Za-z0-9_-]{11})/);
    if (pathMatch) return pathMatch[1];
  } catch {
    const fallback = input.match(/(?:v=|youtu\.be\/|\/shorts\/|\/live\/|\/embed\/)([A-Za-z0-9_-]{11})/);
    if (fallback) return fallback[1];
  }
  return null;
}

export function extractPlaylistId(raw: string): string | null {
  const input = raw.trim();
  try {
    const u = new URL(input);
    const list = u.searchParams.get("list");
    if (list && /^[A-Za-z0-9_-]{10,}$/.test(list)) return list;
  } catch {
    const m = input.match(/[?&]list=([A-Za-z0-9_-]{10,})/);
    if (m) return m[1];
  }
  return null;
}

const INNERTUBE_CLIENTS = [
  {
    name: "VISIONOS",
    headers: {
      "Content-Type": "application/json",
      "X-YouTube-Client-Name": "101",
      "X-YouTube-Client-Version": "1.02",
    },
    client: {
      clientName: "VISIONOS",
      clientVersion: "1.02",
      deviceMake: "Apple",
      deviceModel: "RealityDevice17,1",
      osName: "visionOS",
      osVersion: "26.5.23O471",
      hl: "en",
      gl: "US",
    },
  },
  {
    name: "ANDROID_VR",
    headers: {
      "Content-Type": "application/json",
      "X-YouTube-Client-Name": "28",
      "X-YouTube-Client-Version": "1.65.10",
    },
    client: {
      clientName: "ANDROID_VR",
      clientVersion: "1.65.10",
      deviceMake: "Oculus",
      deviceModel: "Quest 3",
      osName: "Android",
      osVersion: "12L",
      androidSdkVersion: 32,
      hl: "en",
      gl: "US",
    },
  },
  {
    name: "IOS_20",
    headers: {
      "Content-Type": "application/json",
      "X-YouTube-Client-Name": "5",
      "X-YouTube-Client-Version": "20.10.4",
    },
    client: {
      clientName: "IOS",
      clientVersion: "20.10.4",
      deviceMake: "Apple",
      deviceModel: "iPhone16,2",
      osName: "iPhone",
      osVersion: "18.3.2.22D82",
      hl: "en",
      gl: "US",
    },
  },
];

let cachedVisitorData: { value: string; expiresAt: number } | null = null;

async function getVisitorData(fetcher: JsonFetcher, forceRefresh = false, signal?: AbortSignal): Promise<string> {
  if (!forceRefresh && cachedVisitorData && Date.now() < cachedVisitorData.expiresAt) {
    return cachedVisitorData.value;
  }
  try {
    const raw = await fetcher("https://www.youtube.com/sw.js_data", { method: "GET" }, signal);
    const text = typeof raw === "string" ? raw : JSON.stringify(raw ?? "");
    const match = text.match(/"(Cg[a-zA-Z0-9_%-]{20,})"/);
    if (match?.[1]) {
      cachedVisitorData = { value: match[1], expiresAt: Date.now() + 15 * 60 * 1000 };
      return match[1];
    }
  } catch {
    // Proceed without visitorData if sw.js_data fails
  }
  return "";
}

function parseCodec(mimeType: string): string {
  const m = mimeType.match(/codecs="([^"]+)"/);
  return m ? m[1] : "";
}

function extractClenFromHlsUrl(url: string): number {
  const m = url.match(/clen(?:%3D|=)(\d+)/i);
  return m ? Number(m[1]) : 0;
}

function extractItagFromHlsUrl(url: string): number {
  const m = url.match(/\/itag\/(\d+)\//i);
  return m ? Number(m[1]) : 0;
}

function parseHlsMaster(masterText: string, durationSec: number): StreamFormat[] {
  const lines = masterText.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const formats: StreamFormat[] = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    if (line.startsWith("#EXT-X-MEDIA:") && /TYPE=AUDIO/i.test(line)) {
      const uri = line.match(/URI="([^"]+)"/)?.[1];
      const groupId = line.match(/GROUP-ID="([^"]+)"/)?.[1] || "";
      const language = (line.match(/LANGUAGE="([^"]+)"/)?.[1] || "").trim();
      const name = (line.match(/NAME="([^"]+)"/)?.[1] || language || "Original").trim();
      const isDefault = /DEFAULT=YES/i.test(line);
      if (!uri) continue;
      const itag = extractItagFromHlsUrl(uri) || Number(groupId) || 0;
      const clen = extractClenFromHlsUrl(uri);
      const bitrate =
        itag === 234 ? 128000 : itag === 233 ? 48000 : clen && durationSec ? Math.round((clen * 8) / durationSec) : 128000;
      formats.push({
        itag,
        url: uri,
        mimeType: "audio/mp4",
        codec: "mp4a.40.2",
        qualityLabel: `${Math.round(bitrate / 1000)}kbps`,
        width: 0,
        height: 0,
        fps: 0,
        bitrate,
        contentLength: clen,
        isVideo: false,
        isAudio: true,
        isProgressive: false,
        isHls: true,
        audioGroupId: groupId,
        language: language || "default",
        languageName: name,
        isDefaultAudio: isDefault,
      });
      continue;
    }

    if (line.startsWith("#EXT-X-STREAM-INF:")) {
      const nextUrl = lines[i + 1];
      if (!nextUrl || !nextUrl.startsWith("http")) continue;
      const bw = Number(line.match(/BANDWIDTH=(\d+)/)?.[1] || 0);
      const resMatch = line.match(/RESOLUTION=(\d+)x(\d+)/);
      const width = resMatch ? Number(resMatch[1]) : 0;
      const height = resMatch ? Number(resMatch[2]) : 0;
      const fps = Number(line.match(/FRAME-RATE=([\d.]+)/)?.[1] || 30);
      const codecsFull = line.match(/CODECS="([^"]+)"/)?.[1] || "";
      const videoCodec = codecsFull.split(",")[0].trim();
      const audioGroupId = line.match(/AUDIO="([^"]+)"/)?.[1] || "";
      const itag = extractItagFromHlsUrl(nextUrl);
      const clen = extractClenFromHlsUrl(nextUrl) || (bw && durationSec ? Math.round((bw * durationSec) / 8) : 0);

      if (!height) continue;
      formats.push({
        itag,
        url: nextUrl,
        mimeType: "video/mp4",
        codec: videoCodec,
        qualityLabel: fps > 30 ? `${height}p${Math.round(fps)}` : `${height}p`,
        width,
        height,
        fps: Math.round(fps),
        bitrate: bw,
        contentLength: clen,
        isVideo: true,
        isAudio: false,
        isProgressive: false,
        isHls: true,
        audioGroupId,
      });
      i += 1;
    }
  }

  return formats;
}

function normalizeFormat(raw: any, isProgressive: boolean): StreamFormat | null {
  if (!raw?.url || typeof raw.url !== "string") return null;
  const mimeFull = String(raw.mimeType || "");
  const mimeType = mimeFull.split(";")[0].trim().toLowerCase();
  const codec = parseCodec(mimeFull);
  const isVideo = mimeType.startsWith("video/");
  const isAudio = mimeType.startsWith("audio/");
  if (!isVideo && !isAudio) return null;

  const track = raw.audioTrack || {};
  const language = String(track.id || "").split(".")[0] || "default";
  const languageName = String(track.displayName || "Original");
  const isDefaultAudio = Boolean(track.audioIsDefault) || language === "default";

  return {
    itag: Number(raw.itag || 0),
    url: raw.url,
    mimeType,
    codec,
    qualityLabel: String(raw.qualityLabel || raw.audioQuality || ""),
    width: Number(raw.width || 0),
    height: Number(raw.height || 0),
    fps: Number(raw.fps || 0),
    bitrate: Number(raw.bitrate || raw.averageBitrate || 0),
    contentLength: Number(raw.contentLength || 0),
    isVideo,
    isAudio: isAudio || isProgressive,
    isProgressive,
    isHls: false,
    language,
    languageName,
    isDefaultAudio,
  };
}

export function extractAudioLanguages(formats: StreamFormat[]): {
  languages: AudioLanguageOption[];
  defaultLanguage: string;
} {
  const byCode = new Map<string, AudioLanguageOption>();
  for (const f of formats) {
    if (!f.isAudio || f.isVideo) continue;
    const code = f.language || "default";
    const existing = byCode.get(code);
    if (!existing || (f.isDefaultAudio && !existing.isDefault)) {
      byCode.set(code, {
        code,
        label: f.languageName || code,
        isDefault: Boolean(f.isDefaultAudio),
      });
    }
  }
  const languages = Array.from(byCode.values()).sort((a, b) => Number(b.isDefault) - Number(a.isDefault) || a.label.localeCompare(b.label));
  const defaultLanguage = languages.find((l) => l.isDefault)?.code || languages[0]?.code || "default";
  return { languages, defaultLanguage };
}

function pickBestAudio(
  formats: StreamFormat[],
  preferGroupId?: string,
  preferredLanguage?: string
): StreamFormat | undefined {
  const audioOnly = formats.filter((f) => f.isAudio && !f.isVideo);
  if (!audioOnly.length) return undefined;

  // Filter by chosen language first, else prefer DEFAULT=YES original track so multi-dub videos never grab the wrong dub!
  let pool = audioOnly;
  if (preferredLanguage) {
    const langMatches = audioOnly.filter((f) => (f.language || "default") === preferredLanguage);
    if (langMatches.length) pool = langMatches;
  } else {
    const defaultMatches = audioOnly.filter((f) => f.isDefaultAudio);
    if (defaultMatches.length) pool = defaultMatches;
  }

  if (preferGroupId) {
    const exact = pool.find((f) => f.audioGroupId === preferGroupId);
    if (exact) return exact;
  }
  const mp4Audio = pool
    .filter((f) => f.mimeType === "audio/mp4")
    .sort((a, b) => b.bitrate - a.bitrate || b.contentLength - a.contentLength);
  if (mp4Audio.length) return mp4Audio[0];
  return [...pool].sort((a, b) => b.bitrate - a.bitrate)[0];
}

function pickVideoForMaxHeight(
  formats: StreamFormat[],
  maxHeight: number,
  preferH264: boolean
): StreamFormat | undefined {
  const candidates = formats.filter((f) => f.isVideo && !f.isProgressive && f.height > 0 && f.height <= maxHeight);
  if (!candidates.length) {
    const progressive = formats.filter((f) => f.isProgressive && f.height <= maxHeight);
    return progressive.sort((a, b) => b.height - a.height || b.bitrate - a.bitrate)[0];
  }

  const score = (f: StreamFormat) => {
    const isH264 = f.codec.startsWith("avc1");
    const isAv1 = f.codec.startsWith("av01");
    const isVp9 = f.codec.startsWith("vp09") || f.codec.startsWith("vp9");
    const isMp4 = f.mimeType === "video/mp4";
    const codecRank = preferH264
      ? isH264 ? 35 : isVp9 ? 20 : isAv1 ? 15 : 5
      : isH264 ? 26 : isVp9 ? 25 : isMp4 && isAv1 ? 24 : 10;
    return f.height * 10000 + codecRank * 100 + f.fps;
  };

  return [...candidates].sort((a, b) => score(b) - score(a) || b.bitrate - a.bitrate)[0];
}

export function buildOptionsForLanguage(formats: StreamFormat[], language?: string): FormatOption[] {
  const defaultAudio = pickBestAudio(formats, undefined, language);

  const makeVideoOption = (
    id: "best" | "1080p" | "720p",
    label: string,
    maxHeight: number,
    preferH264: boolean
  ): FormatOption => {
    const vid = pickVideoForMaxHeight(formats, maxHeight, preferH264);
    if (!vid) {
      return { id, label, detail: "Unavailable", available: false, estimatedBytes: null, container: "mp4" };
    }
    const aud = vid.isProgressive ? undefined : pickBestAudio(formats, vid.audioGroupId, language) || defaultAudio;
    const container: "mp4" | "webm" = vid.mimeType === "video/webm" ? "webm" : "mp4";
    const totalBytes = (vid.contentLength || 0) + (aud?.contentLength || 0);
    const codecTag = vid.codec.startsWith("avc1")
      ? "H.264"
      : vid.codec.startsWith("av01")
        ? "AV1"
        : vid.codec.startsWith("vp09") || vid.codec.startsWith("vp9")
          ? "VP9"
          : container.toUpperCase();
    const resLabel = vid.qualityLabel || `${vid.height}p`;
    return {
      id,
      label,
      detail: `${resLabel} · ${codecTag} ${container.toUpperCase()}`,
      available: true,
      estimatedBytes: totalBytes > 0 ? totalBytes : null,
      container,
      videoStream: vid,
      audioStream: aud,
    };
  };

  const audioBytes = defaultAudio?.contentLength || 0;
  const audioKbps = defaultAudio ? Math.round(defaultAudio.bitrate / 1000) : 0;

  return [
    makeVideoOption("best", "4K / Best", 4320, false),
    makeVideoOption("1080p", "1080p MP4", 1080, true),
    makeVideoOption("720p", "720p MP4", 720, true),
    {
      id: "audio",
      label: "Audio M4A",
      detail: defaultAudio ? `${audioKbps || 128} kbps AAC` : "Unavailable",
      available: Boolean(defaultAudio),
      estimatedBytes: audioBytes > 0 ? audioBytes : null,
      container: "m4a",
      audioStream: defaultAudio,
    },
    {
      id: "mp3",
      label: "MP3 Audio",
      detail: defaultAudio ? "High-quality VBR MP3" : "Unavailable",
      available: Boolean(defaultAudio),
      estimatedBytes: audioBytes > 0 ? Math.round(audioBytes * 1.15) : null,
      container: "mp3",
      audioStream: defaultAudio,
    },
  ];
}

export async function fetchVideoMetadata(
  videoUrlOrId: string,
  fetcher: JsonFetcher,
  signal?: AbortSignal
): Promise<VideoMetadata> {
  const videoId = extractVideoId(videoUrlOrId);
  if (!videoId) {
    throw new Error("Please paste a valid YouTube video, Shorts, or playlist URL.");
  }

  let lastReason = "Could not load video streams from YouTube.";
  let visitorData = await getVisitorData(fetcher, false, signal);

  for (let i = 0; i < INNERTUBE_CLIENTS.length; i++) {
    const profile = INNERTUBE_CLIENTS[i];
    const headers: Record<string, string> = { ...profile.headers };
    const client: Record<string, unknown> = { ...profile.client };
    if (visitorData) {
      headers["X-Goog-Visitor-Id"] = visitorData;
      client.visitorData = visitorData;
    }

    const data = await fetcher(
      "https://www.youtube.com/youtubei/v1/player?prettyPrint=false",
      {
        method: "POST",
        headers,
        body: {
          videoId,
          context: { client },
          contentCheckOk: true,
          racyCheckOk: true,
        },
      },
      signal
    );

    const status = data?.playabilityStatus?.status;
    if (status !== "OK") {
      lastReason = data?.playabilityStatus?.reason || `YouTube returned status: ${status || "UNKNOWN"}`;
      if (status === "LOGIN_REQUIRED" && i === 0) {
        visitorData = await getVisitorData(fetcher, true, signal);
      }
      continue;
    }

    const details = data.videoDetails || {};
    const duration = Number(details.lengthSeconds || 0);
    const thumbs = details.thumbnail?.thumbnails || [];
    const bestThumb = thumbs[thumbs.length - 1]?.url || `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;

    let formats: StreamFormat[] = [];
    const hlsUrl = data?.streamingData?.hlsManifestUrl;
    if (typeof hlsUrl === "string" && hlsUrl.startsWith("https://")) {
      try {
        const masterRaw = await fetcher(hlsUrl, { method: "GET" }, signal);
        const masterText = typeof masterRaw === "string" ? masterRaw : "";
        if (masterText.includes("#EXTM3U")) {
          formats = parseHlsMaster(masterText, duration);
        }
      } catch {
        // Fall through to adaptiveFormats
      }
    }

    if (!formats.length) {
      const progressive = (data?.streamingData?.formats || [])
        .map((f: any) => normalizeFormat(f, true))
        .filter(Boolean) as StreamFormat[];
      const adaptive = (data?.streamingData?.adaptiveFormats || [])
        .map((f: any) => normalizeFormat(f, false))
        .filter(Boolean) as StreamFormat[];
      formats = [...adaptive, ...progressive];
    }

    if (!formats.length) {
      lastReason = "No downloadable streams were returned for this video.";
      continue;
    }

    const { languages, defaultLanguage } = extractAudioLanguages(formats);

    return {
      videoId,
      title: String(details.title || `YouTube Video (${videoId})`),
      uploader: String(details.author || ""),
      duration,
      thumbnail: bestThumb,
      webpageUrl: `https://www.youtube.com/watch?v=${videoId}`,
      formats,
      options: buildOptionsForLanguage(formats, defaultLanguage),
      audioLanguages: languages,
      defaultLanguage,
    };
  }

  throw new Error(lastReason);
}

function collectPlaylistEntries(node: any, out: PlaylistEntry[], seen: Set<string>): void {
  if (!node || typeof node !== "object") return;
  if (Array.isArray(node)) {
    for (const item of node) collectPlaylistEntries(item, out, seen);
    return;
  }

  if (node.lockupViewModel && typeof node.lockupViewModel === "object") {
    const vm = node.lockupViewModel;
    const id = String(vm.contentId || "");
    if (VIDEO_ID_RE.test(id) && !seen.has(id)) {
      seen.add(id);
      const title = vm.metadata?.lockupMetadataViewModel?.title?.content || `Video ${id}`;
      const sources = vm.contentImage?.thumbnailViewModel?.image?.sources || [];
      const thumbnail = sources[sources.length - 1]?.url || `https://i.ytimg.com/vi/${id}/mqdefault.jpg`;
      const durationText =
        vm.contentImage?.thumbnailViewModel?.overlays?.[0]?.thumbnailBottomOverlayViewModel?.badges?.[0]
          ?.thumbnailBadgeViewModel?.text || "";
      out.push({
        id,
        title: String(title),
        url: `https://www.youtube.com/watch?v=${id}`,
        thumbnail,
        durationText: String(durationText),
      });
    }
    return;
  }

  if (node.playlistVideoRenderer && typeof node.playlistVideoRenderer === "object") {
    const r = node.playlistVideoRenderer;
    const id = String(r.videoId || "");
    if (VIDEO_ID_RE.test(id) && !seen.has(id)) {
      seen.add(id);
      const title =
        r.title?.runs?.map((x: any) => x.text).join("") ||
        r.title?.simpleText ||
        `Video ${id}`;
      const thumbs = r.thumbnail?.thumbnails || [];
      const thumbnail = thumbs[thumbs.length - 1]?.url || `https://i.ytimg.com/vi/${id}/mqdefault.jpg`;
      const durationText = r.lengthText?.simpleText || "";
      out.push({
        id,
        title: String(title),
        url: `https://www.youtube.com/watch?v=${id}`,
        thumbnail,
        durationText: String(durationText),
      });
    }
    return;
  }

  for (const val of Object.values(node)) {
    if (val && typeof val === "object") {
      collectPlaylistEntries(val, out, seen);
    }
  }
}

export async function fetchPlaylistMetadata(
  playlistUrlOrId: string,
  fetcher: JsonFetcher,
  signal?: AbortSignal
): Promise<PlaylistMetadata> {
  const playlistId = extractPlaylistId(playlistUrlOrId) || playlistUrlOrId.trim();
  if (!playlistId) throw new Error("Invalid YouTube playlist URL.");

  const data = await fetcher(
    "https://www.youtube.com/youtubei/v1/browse?prettyPrint=false",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: {
        browseId: playlistId.startsWith("VL") ? playlistId : `VL${playlistId}`,
        context: {
          client: {
            clientName: "WEB",
            clientVersion: "2.20250312.01.00",
            hl: "en",
            gl: "US",
          },
        },
      },
    },
    signal
  );

  const entries: PlaylistEntry[] = [];
  collectPlaylistEntries(data, entries, new Set());
  if (!entries.length) {
    throw new Error("Could not find public videos in this playlist (it may be private or a dynamic Mix).");
  }

  const title =
    data?.metadata?.playlistMetadataRenderer?.title ||
    data?.header?.playlistHeaderRenderer?.title?.simpleText ||
    data?.header?.pageHeaderRenderer?.pageTitle ||
    "YouTube Playlist";

  const uploader =
    data?.header?.playlistHeaderRenderer?.ownerText?.runs?.[0]?.text || "";

  return {
    playlistId,
    title: String(title),
    uploader: String(uploader),
    entries,
  };
}

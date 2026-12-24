import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  CheckSquare,
  Code2,
  Download,
  ExternalLink,
  Github,
  Globe,
  Loader2,
  Moon,
  PlayCircle,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  Square,
  Sun,
  Trash2,
  X,
} from "lucide-react";
import {
  bridgeFetchBytes,
  bridgeFetchJson,
  isBridgeOutdated,
  MIN_BRIDGE_VERSION,
  pingBridge,
  subscribeBridge,
  type BridgeState,
} from "./lib/bridge";
import { downloadStreamsConcurrently } from "./lib/downloader";
import { fmtBytes, fmtDuration, fmtEta, fmtSpeed, sanitizeFilename } from "./lib/format";
import { muxVideoAndAudio, packageAudioToM4a, preloadFFmpeg, transcodeToMp3 } from "./lib/muxer";
import { mimeForContainer, saveBytesToDisk } from "./lib/saveFile";
import {
  buildOptionsForLanguage,
  extractPlaylistId,
  extractVideoId,
  fetchPlaylistMetadata,
  fetchVideoMetadata,
  type FormatOption,
  type FormatPreset,
  type PlaylistMetadata,
  type VideoMetadata,
} from "./lib/youtube";

type JobStatus = "downloading" | "muxing" | "done" | "error" | "canceled";

interface LocalJob {
  id: string;
  title: string;
  thumbnail: string;
  formatLabel: string;
  status: JobStatus;
  progress: number;
  detail: string;
  filename?: string;
  mimeType?: string;
  blobBytes?: Uint8Array;
}

const VALID_PRESETS = new Set<FormatPreset>(["best", "1080p", "720p", "audio", "mp3"]);
const LARGE_FILE_WARN_BYTES = 1.2 * 1024 * 1024 * 1024; // 1.2 GiB

const SIMPLE_LABELS: Record<FormatPreset, string> = {
  best: "Best / 4K",
  "1080p": "1080p",
  "720p": "720p",
  audio: "Audio",
  mp3: "MP3",
};

function ChatGptLogo({ size = 14 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M22.28 9.82a5.98 5.98 0 0 0-.52-4.91 6.05 6.05 0 0 0-6.51-2.9A6.07 6.07 0 0 0 4.98 4.18a5.98 5.98 0 0 0-4 2.9 6.05 6.05 0 0 0 .74 7.1 5.98 5.98 0 0 0 .51 4.91 6.05 6.05 0 0 0 6.51 2.9A5.98 5.98 0 0 0 13.26 24a6.06 6.06 0 0 0 5.77-4.21 5.99 5.99 0 0 0 4-2.9 6.06 6.06 0 0 0-.75-7.07zM13.26 22.43a4.48 4.48 0 0 1-2.88-1.04l.14-.08 4.78-2.76a.8.8 0 0 0 .39-.68v-6.74l2.02 1.17a.07.07 0 0 1 .04.05v5.58a4.5 4.5 0 0 1-4.49 4.5zM3.6 18.3a4.47 4.47 0 0 1-.54-3.01l.14.09 4.78 2.76a.77.77 0 0 0 .78 0l5.84-3.37v2.33a.08.08 0 0 1-.03.06l-4.84 2.79a4.5 4.5 0 0 1-6.13-1.65zM2.34 7.9a4.49 4.49 0 0 1 2.37-1.97V11.6a.77.77 0 0 0 .39.68l5.81 3.35-2.02 1.17a.08.08 0 0 1-.07 0L4 14.01A4.5 4.5 0 0 1 2.34 7.9zm16.6 3.86-5.84-3.37 2.02-1.16a.08.08 0 0 1 .07 0l4.83 2.79a4.49 4.49 0 0 1-.68 8.1v-5.68a.79.79 0 0 0-.4-.68zm2.01-3.02-.14-.09-4.77-2.78a.78.78 0 0 0-.79 0L9.41 9.23V6.9a.07.07 0 0 1 .03-.06l4.83-2.79a4.5 4.5 0 0 1 6.68 4.66zM8.31 12.86l-2.02-1.16a.08.08 0 0 1-.04-.06V6.07a4.5 4.5 0 0 1 7.38-3.45l-.14.08L8.7 5.46a.8.8 0 0 0-.39.68zm1.1-2.37 2.6-1.5 2.6 1.5v3l-2.6 1.5-2.6-1.5z" />
    </svg>
  );
}

function getStoreLink(): { label: string; url: string } {
  const ua = navigator.userAgent;
  if (/Firefox\//i.test(ua)) {
    return {
      label: "Firefox Add-ons",
      url: "https://addons.mozilla.org/firefox/addon/tampermonkey/",
    };
  }
  if (/Safari\//i.test(ua) && !/Chrome|Chromium|Edg/i.test(ua)) {
    return {
      label: "Safari App Store",
      url: "https://apps.apple.com/app/userscripts/id1463298887",
    };
  }
  return {
    label: "Chrome Web Store",
    url: "https://chromewebstore.google.com/detail/tampermonkey/dhdgffkkebhmkfjojejmpbldmpobfkfo",
  };
}

function resolveInitialTheme(): "light" | "dark" {
  const params = new URLSearchParams(window.location.search);
  const q = params.get("theme");
  if (q === "dark" || q === "light") return q;
  try {
    const saved = localStorage.getItem("holen_theme");
    if (saved === "dark" || saved === "light") return saved;
  } catch {}
  return "light";
}

export default function App() {
  const [bridge, setBridge] = useState<BridgeState>({
    connected: false,
    mode: null,
    version: "",
    directFetch: false,
  });
  const [theme, setTheme] = useState<"light" | "dark">(resolveInitialTheme);
  const [showSetup, setShowSetup] = useState(false);
  const [showUninstall, setShowUninstall] = useState(false);
  const [videoAvailable, setVideoAvailable] = useState(true);

  const [urlInput, setUrlInput] = useState("");
  const [analyzing, setAnalyzing] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [videoMeta, setVideoMeta] = useState<VideoMetadata | null>(null);
  const [selectedLang, setSelectedLang] = useState<string>("default");
  const [playlistMeta, setPlaylistMeta] = useState<PlaylistMetadata | null>(null);
  const [selectedPreset, setSelectedPreset] = useState<FormatPreset>("1080p");
  const [selectedPlaylistIds, setSelectedPlaylistIds] = useState<Set<string>>(new Set());
  const [playlistProgress, setPlaylistProgress] = useState<{ done: number; total: number; running: boolean } | null>(null);

  const [jobs, setJobs] = useState<LocalJob[]>([]);
  const controllersRef = useRef<Map<string, AbortController>>(new Map());
  const playlistCancelRef = useRef(false);
  const handledAutoRef = useRef(false);

  const onAndroid = useMemo(() => /Android/i.test(navigator.userAgent), []);
  const isEmbed = useMemo(() => new URLSearchParams(window.location.search).get("embed") === "1", []);
  const storeInfo = useMemo(() => getStoreLink(), []);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    if (!isEmbed) {
      try {
        localStorage.setItem("holen_theme", theme);
      } catch {}
    }
  }, [theme, isEmbed]);

  const activeOptions = useMemo(() => {
    if (!videoMeta) return [];
    if (videoMeta.audioLanguages.length <= 1) return videoMeta.options;
    return buildOptionsForLanguage(videoMeta.formats, selectedLang);
  }, [videoMeta, selectedLang]);

  const selectedOption = useMemo(
    () => activeOptions.find((o) => o.id === selectedPreset),
    [activeOptions, selectedPreset]
  );

  const chatGptAuditUrl = useMemo(() => {
    const scriptUrl = `${window.location.origin}/holen-bridge.user.js`;
    const prompt = [
      `Please inspect this open-source userscript and tell me in plain English if it is safe to run:`,
      scriptUrl,
      ``,
      `Check specifically:`,
      `1. Which domains can it connect to?`,
      `2. Does it send my cookies, passwords, browsing history, or data to any third-party server?`,
      `3. Is there any obfuscated or hidden code?`,
    ].join("\n");
    return `https://chatgpt.com/?q=${encodeURIComponent(prompt)}`;
  }, []);

  useEffect(() => {
    const unsub = subscribeBridge((next) => {
      setBridge(next);
      if (next.connected) setShowSetup(false);
    });
    const onFocus = () => pingBridge();
    window.addEventListener("focus", onFocus);
    return () => {
      unsub();
      window.removeEventListener("focus", onFocus);
    };
  }, []);

  // Listen for Cancel requests from the parent YouTube progress toast + Esc to close
  useEffect(() => {
    if (!isEmbed) return;
    const onMsg = (ev: MessageEvent) => {
      const m = ev.data;
      if (m && m.source === "holen-host" && m.type === "CANCEL_JOB") {
        if (m.id && controllersRef.current.has(m.id)) {
          controllersRef.current.get(m.id)?.abort();
        } else {
          controllersRef.current.forEach((ctrl) => ctrl.abort());
        }
      }
    };
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === "Escape" && window.parent !== window) {
        window.parent.postMessage({ source: "holen-embed", type: "CLOSE" }, "*");
      }
    };
    window.addEventListener("message", onMsg);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("message", onMsg);
      window.removeEventListener("keydown", onKey);
    };
  }, [isEmbed]);

  const updateJob = useCallback((id: string, patch: Partial<LocalJob>) => {
    setJobs((prev) => prev.map((j) => (j.id === id ? { ...j, ...patch } : j)));
  }, []);

  const startVideoDownload = useCallback(
    async (meta: VideoMetadata, preset: FormatPreset, langOverride?: string) => {
      const opts =
        langOverride && meta.audioLanguages.length > 1
          ? buildOptionsForLanguage(meta.formats, langOverride)
          : meta.options;

      const option: FormatOption | undefined =
        opts.find((o) => o.id === preset && o.available) ||
        opts.find((o) => o.available);

      if (!option) {
        setErrorMsg("That quality isn't available for this video.");
        return;
      }

      const jobId = `job_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      const controller = new AbortController();
      controllersRef.current.set(jobId, controller);

      setJobs((prev) => [
        {
          id: jobId,
          title: meta.title,
          thumbnail: meta.thumbnail,
          formatLabel: SIMPLE_LABELS[option.id],
          status: "downloading",
          progress: 0,
          detail: "Starting…",
        },
        ...prev,
      ]);

      // In YouTube inline modal, auto-close modal smoothly so user goes right back to their video
      if (isEmbed && window.parent !== window) {
        setTimeout(() => {
          window.parent.postMessage({ source: "holen-embed", type: "STARTED", id: jobId }, "*");
        }, 60);
      }

      // Fetch cover artwork JPEG in parallel for MP3 / M4A metadata tags (best-effort)
      const coverPromise: Promise<Uint8Array | null> =
        (option.id === "audio" || option.id === "mp3") && meta.thumbnail
          ? bridgeFetchBytes(meta.thumbnail, controller.signal).catch(() => null)
          : Promise.resolve(null);

      try {
        let finalBytes: Uint8Array;
        let container = option.container;

        if (option.id === "audio" || option.id === "mp3") {
          const aud = option.audioStream;
          if (!aud) throw new Error("Audio unavailable.");

          const [[audioTrack], coverBytes] = await Promise.all([
            downloadStreamsConcurrently(
              [{ url: aud.url, contentLength: aud.contentLength, isHls: aud.isHls, isAudio: true }],
              (p) => {
                const bits = [`${p.percent}%`, fmtSpeed(p.speedBytesPerSec), fmtEta(p.etaSeconds)].filter(Boolean);
                updateJob(jobId, {
                  progress: option.id === "mp3" ? Math.round(p.percent * 0.7) : Math.round(p.percent * 0.92),
                  detail: bits.join(" · "),
                });
              },
              controller.signal
            ),
            coverPromise,
          ]);

          const tags = { title: meta.title, artist: meta.uploader, coverBytes };

          if (option.id === "mp3") {
            updateJob(jobId, { status: "muxing", detail: "Saving as MP3…" });
            finalBytes = await transcodeToMp3(
              audioTrack.bytes,
              audioTrack.ext,
              () => updateJob(jobId, { detail: "Saving as MP3…" }),
              (pct) => updateJob(jobId, { progress: 70 + Math.round(pct * 0.3) }),
              tags
            );
            container = "mp3";
          } else {
            updateJob(jobId, { status: "muxing", progress: 95, detail: "Finishing audio…" });
            finalBytes = await packageAudioToM4a(audioTrack.bytes, audioTrack.ext, undefined, tags);
            container = "m4a";
          }
        } else {
          const vid = option.videoStream;
          if (!vid) throw new Error("Video unavailable.");

          if (vid.isProgressive || !option.audioStream) {
            const [vidTrack] = await downloadStreamsConcurrently(
              [{ url: vid.url, contentLength: vid.contentLength, isHls: vid.isHls, isAudio: false }],
              (p) => {
                const bits = [`${p.percent}%`, fmtSpeed(p.speedBytesPerSec), fmtEta(p.etaSeconds)].filter(Boolean);
                updateJob(jobId, { progress: p.percent, detail: bits.join(" · ") });
              },
              controller.signal
            );
            finalBytes = vidTrack.bytes;
          } else {
            const aud = option.audioStream;
            const [videoTrack, audioTrack] = await downloadStreamsConcurrently(
              [
                { url: vid.url, contentLength: vid.contentLength, isHls: vid.isHls, isAudio: false },
                { url: aud.url, contentLength: aud.contentLength, isHls: aud.isHls, isAudio: true },
              ],
              (p) => {
                const bits = [`${p.percent}%`, fmtSpeed(p.speedBytesPerSec), fmtEta(p.etaSeconds)].filter(Boolean);
                updateJob(jobId, { progress: Math.round(p.percent * 0.92), detail: bits.join(" · ") });
              },
              controller.signal
            );

            updateJob(jobId, { status: "muxing", progress: 95, detail: "Finishing video…" });
            finalBytes = await muxVideoAndAudio(
              videoTrack.bytes,
              audioTrack.bytes,
              option.container === "webm" ? "webm" : "mp4",
              () => updateJob(jobId, { detail: "Finishing video…" }),
              { videoExt: videoTrack.ext, audioExt: audioTrack.ext },
              { title: meta.title, artist: meta.uploader }
            );
          }
        }

        const safeTitle = sanitizeFilename(meta.title);
        const tag = option.id === "audio" || option.id === "mp3" ? "" : ` [${option.id}]`;
        const filename = `${safeTitle}${tag}.${container}`;
        const mimeType = mimeForContainer(container);

        saveBytesToDisk(finalBytes, filename, mimeType);
        updateJob(jobId, {
          status: "done",
          progress: 100,
          detail: `Saved · ${fmtBytes(finalBytes.byteLength)}`,
          filename,
          mimeType,
          blobBytes: finalBytes,
        });
      } catch (err) {
        if (controller.signal.aborted) {
          updateJob(jobId, { status: "canceled", detail: "Canceled" });
        } else {
          updateJob(jobId, {
            status: "error",
            detail: err instanceof Error ? err.message : "Download failed",
          });
        }
      } finally {
        controllersRef.current.delete(jobId);
      }
    },
    [updateJob, isEmbed]
  );

  const analyzeUrl = useCallback(
    async (raw: string, opts?: { autoDownload?: boolean; presetOverride?: FormatPreset }) => {
      const cleaned = raw.trim();
      if (!cleaned) return;
      if (!bridge.connected) {
        setShowSetup(true);
        setErrorMsg("Complete the quick 2-step setup below first.");
        return;
      }

      setAnalyzing(true);
      setErrorMsg(null);
      setVideoMeta(null);
      setPlaylistMeta(null);

      try {
        const videoId = extractVideoId(cleaned);
        const playlistId = extractPlaylistId(cleaned);

        if (playlistId && !videoId) {
          const pl = await fetchPlaylistMetadata(playlistId, bridgeFetchJson);
          setPlaylistMeta(pl);
          setSelectedPlaylistIds(new Set(pl.entries.slice(0, 10).map((e) => e.id)));
          preloadFFmpeg();
          return;
        }

        if (videoId) {
          const meta = await fetchVideoMetadata(videoId, bridgeFetchJson);
          setVideoMeta(meta);
          setSelectedLang(meta.defaultLanguage);
          // Pre-warm FFmpeg WASM in the background while the user chooses a quality
          preloadFFmpeg();
          const preset = opts?.presetOverride || selectedPreset;
          if (opts?.presetOverride) setSelectedPreset(opts.presetOverride);
          if (opts?.autoDownload) void startVideoDownload(meta, preset, meta.defaultLanguage);
          return;
        }

        throw new Error("Paste a YouTube video, Shorts, or playlist link.");
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : "Could not load that link.");
      } finally {
        setAnalyzing(false);
      }
    },
    [bridge.connected, selectedPreset, startVideoDownload]
  );

  useEffect(() => {
    if (handledAutoRef.current) return;
    const params = new URLSearchParams(window.location.search);
    const incomingUrl = params.get("url");
    if (!incomingUrl) return;

    setUrlInput(incomingUrl);
    const fmt = params.get("format") as FormatPreset | null;
    const validFmt = fmt && VALID_PRESETS.has(fmt) ? fmt : undefined;
    if (validFmt) setSelectedPreset(validFmt);

    if (!bridge.connected) return;
    handledAutoRef.current = true;
    void analyzeUrl(incomingUrl, {
      autoDownload: params.get("auto") === "1" && Boolean(validFmt),
      presetOverride: validFmt,
    });
  }, [bridge.connected, analyzeUrl]);

  const handlePlaylistDownload = async () => {
    if (!playlistMeta) return;
    const chosen = playlistMeta.entries.filter((e) => selectedPlaylistIds.has(e.id));
    if (!chosen.length) return;
    playlistCancelRef.current = false;
    setPlaylistProgress({ done: 0, total: chosen.length, running: true });

    let done = 0;
    for (const entry of chosen) {
      if (playlistCancelRef.current) break;
      try {
        const meta = await fetchVideoMetadata(entry.id, bridgeFetchJson);
        if (playlistCancelRef.current) break;
        await startVideoDownload(meta, selectedPreset, meta.defaultLanguage);
      } catch (err) {
        setJobs((prev) => [
          {
            id: `err_${entry.id}_${Date.now()}`,
            title: entry.title,
            thumbnail: entry.thumbnail,
            formatLabel: SIMPLE_LABELS[selectedPreset],
            status: "error",
            progress: 0,
            detail: err instanceof Error ? err.message : "Failed",
          },
          ...prev,
        ]);
      }
      done += 1;
      setPlaylistProgress({ done, total: chosen.length, running: !playlistCancelRef.current && done < chosen.length });
    }
    setPlaylistProgress((prev) => (prev ? { ...prev, running: false } : null));
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLInputElement>) => {
    const pasted = e.clipboardData.getData("text").trim();
    if (pasted && (extractVideoId(pasted) || extractPlaylistId(pasted))) {
      setUrlInput(pasted);
      if (bridge.connected) setTimeout(() => void analyzeUrl(pasted), 20);
    }
  };

  const outdatedBridge = bridge.connected && bridge.mode === "userscript" && isBridgeOutdated(bridge.version);
  const needsSetup = !bridge.connected || showSetup;

  const [embedTimedOut, setEmbedTimedOut] = useState(false);

  useEffect(() => {
    if (!isEmbed || bridge.connected) {
      setEmbedTimedOut(false);
      return;
    }
    const t = setTimeout(() => setEmbedTimedOut(true), 2500);
    return () => clearTimeout(t);
  }, [isEmbed, bridge.connected]);

  // Stream live job progress to parent YouTube page for the bottom-right progress bar
  useEffect(() => {
    if (!isEmbed || window.parent === window) return;
    const latest = jobs[0];
    if (!latest) return;
    window.parent.postMessage(
      {
        source: "holen-embed",
        type: "JOB_PROGRESS",
        job: {
          id: latest.id,
          title: latest.title,
          formatLabel: latest.formatLabel,
          status: latest.status,
          progress: latest.progress,
          detail: latest.detail,
        },
      },
      "*"
    );
  }, [isEmbed, jobs]);

  // Centered resizable inline modal mode (?embed=1) directly inside YouTube
  if (isEmbed) {
    const incomingUrl = new URLSearchParams(window.location.search).get("url") || "";
    const fullTabUrl = incomingUrl ? `${window.location.origin}/?url=${encodeURIComponent(incomingUrl)}` : window.location.origin;

    return (
      <main className="embed-shell">
        {!bridge.connected && !embedTimedOut && (
          <div className="embed-video-row" style={{ justifyContent: "center", padding: "28px 14px", fontWeight: 800, fontSize: "16px" }}>
            <Loader2 size={18} className="spin" /> Connecting to HOLEN…
          </div>
        )}

        {!bridge.connected && embedTimedOut && (
          <div className="embed-video-row" style={{ flexDirection: "column", alignItems: "stretch", gap: "12px", padding: "16px" }}>
            <strong style={{ fontSize: "16px" }}>HOLEN script didn't connect inside YouTube</strong>
            <span style={{ fontSize: "14px", color: "var(--muted)" }}>
              Make sure you updated to v{MIN_BRIDGE_VERSION} (and Tampermonkey is allowed to run in iframes).
            </span>
            <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
              <a className="btn btn-red btn-sm" href="/holen-bridge.user.js" target="_blank" rel="noreferrer">
                <Download size={14} /> Update v{MIN_BRIDGE_VERSION}
              </a>
              <a className="btn btn-sm" href={fullTabUrl} target="_blank" rel="noreferrer">
                Open Full Page <ExternalLink size={13} />
              </a>
            </div>
          </div>
        )}

        {bridge.connected && outdatedBridge && (
          <div
            className="embed-video-row"
            style={{
              justifyContent: "space-between",
              gap: "10px",
              padding: "11px 13px",
              background: "color-mix(in srgb, var(--yellow) 26%, var(--surface))",
            }}
          >
            <div style={{ minWidth: 0 }}>
              <strong style={{ display: "block", fontSize: "14px" }}>
                Update available: HOLEN v{MIN_BRIDGE_VERSION}
              </strong>
              <span style={{ fontSize: "12.5px", color: "var(--muted)" }}>
                You&apos;re on v{bridge.version || "1.0"} — 1-click update for auto-hide, minimize tab &amp; YouTube update popups.
              </span>
            </div>
            <a
              className="btn btn-red btn-sm"
              style={{ flexShrink: 0 }}
              href="/holen-bridge.user.js"
              target="_blank"
              rel="noreferrer"
            >
              <Download size={13} /> Update
            </a>
          </div>
        )}

        {bridge.connected && analyzing && (
          <div className="embed-video-row" style={{ justifyContent: "center", padding: "28px 14px", fontWeight: 800, fontSize: "16px" }}>
            <Loader2 size={18} className="spin" /> Loading video sizes…
          </div>
        )}

        {errorMsg && (
          <div className="alert" style={{ marginTop: 0, fontSize: "14px" }}>
            <AlertTriangle size={17} style={{ flexShrink: 0 }} />
            <span>{errorMsg}</span>
          </div>
        )}

        {videoMeta && (
          <>
            <div className="embed-video-row">
              <img className="embed-thumb" src={videoMeta.thumbnail} alt="" />
              <div style={{ minWidth: 0 }}>
                <div className="embed-title">{videoMeta.title}</div>
                <div className="embed-sub">
                  {videoMeta.uploader}
                  {videoMeta.duration > 0 ? ` · ${fmtDuration(videoMeta.duration)}` : ""}
                </div>
              </div>
            </div>

            {videoMeta.audioLanguages.length > 1 && (
              <div className="lang-bar">
                <span style={{ display: "inline-flex", alignItems: "center", gap: "6px" }}>
                  <Globe size={15} /> Audio language
                </span>
                <select
                  className="lang-select"
                  value={selectedLang}
                  onChange={(e) => setSelectedLang(e.target.value)}
                >
                  {videoMeta.audioLanguages.map((lang) => (
                    <option key={lang.code} value={lang.code}>
                      {lang.label}{lang.isDefault ? " (Original)" : ""}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div className="embed-formats">
              {activeOptions.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  className="embed-fmt-btn"
                  disabled={!opt.available}
                  onClick={() => void startVideoDownload(videoMeta, opt.id, selectedLang)}
                >
                  <span>{SIMPLE_LABELS[opt.id]}</span>
                  <span className="embed-fmt-right">
                    {opt.estimatedBytes && <span className="embed-size-tag">{fmtBytes(opt.estimatedBytes)}</span>}
                    <Download size={18} />
                  </span>
                </button>
              ))}
            </div>
          </>
        )}

        {jobs.length > 0 && (
          <div className="queue-list">
            {jobs.slice(0, 3).map((job) => (
              <div key={job.id} className="job-card" style={{ gridTemplateColumns: "1fr auto", padding: "10px 12px" }}>
                <div style={{ minWidth: 0 }}>
                  <div className="job-meta" style={{ color: "var(--ink)", fontSize: "14px" }}>
                    {job.formatLabel} · {job.detail}
                  </div>
                  <div className="progress-track">
                    <div
                      className={`progress-fill ${job.status === "done" ? "done" : job.status === "error" ? "error" : ""}`}
                      style={{ width: `${job.progress}%` }}
                    />
                  </div>
                </div>
                <div style={{ display: "flex", gap: "6px" }}>
                  {(job.status === "downloading" || job.status === "muxing") && (
                    <button type="button" className="btn btn-sm" onClick={() => controllersRef.current.get(job.id)?.abort()}>
                      <X size={14} />
                    </button>
                  )}
                  {job.status === "done" && job.blobBytes && job.filename && job.mimeType && (
                    <button
                      type="button"
                      className="btn btn-green btn-sm"
                      onClick={() => saveBytesToDisk(job.blobBytes!, job.filename!, job.mimeType!)}
                    >
                      <Download size={14} />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </main>
    );
  }

  return (
    <main className="shell">
      {/* ── Minimal Header ────────────────────────────────────── */}
      <header className="topbar">
        <div className="brand">
          <div className="brand-mark">▼</div>
          <div className="brand-title">HOLEN</div>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => setTheme((t) => (t === "dark" ? "light" : "dark"))}
            title={theme === "dark" ? "Switch to light theme" : "Switch to dark theme"}
            aria-label="Toggle theme"
          >
            {theme === "dark" ? <Sun size={14} /> : <Moon size={14} />}
          </button>

          <button
            type="button"
            className={`status-pill ${bridge.connected ? "ready" : ""}`}
            onClick={() => {
              setShowUninstall(false);
              setShowSetup((s) => !s);
            }}
          >
            <span className="dot" />
            {bridge.connected ? "Ready" : "Quick setup"}
          </button>

          {bridge.connected && (
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => {
                setShowSetup(false);
                setShowUninstall((u) => !u);
              }}
              title="How to uninstall HOLEN"
            >
              <Trash2 size={13} /> Uninstall
            </button>
          )}
        </div>
      </header>

      {/* ── Uninstall Panel ───────────────────────────────────── */}
      {showUninstall && (
        <section className="card uninstall-card">
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "10px" }}>
            <strong style={{ fontSize: "16px" }}>Uninstall HOLEN in 2 clicks</strong>
            <button type="button" className="btn btn-sm" onClick={() => setShowUninstall(false)}>
              <X size={13} /> Close
            </button>
          </div>
          <ol className="steps" style={{ margin: "10px 0 12px" }}>
            <li className="step">
              <div className="step-left">
                <span className="step-badge">1</span>
                <span>
                  Click the <strong>Tampermonkey</strong> (or Violentmonkey) icon in your browser toolbar →{" "}
                  <strong>Dashboard</strong>.
                </span>
              </div>
            </li>
            <li className="step">
              <div className="step-left">
                <span className="step-badge">2</span>
                <span>
                  Click the <strong>trash icon</strong> next to <strong>HOLEN — Fast Browser Downloader Bridge</strong>.
                  (Optional: right-click Tampermonkey → <strong>Remove</strong> if you don't use other scripts.)
                </span>
              </div>
            </li>
          </ol>
          <button type="button" className="btn btn-sm" onClick={() => window.location.reload()}>
            <RefreshCw size={13} /> Check status after removing
          </button>
        </section>
      )}

      {/* ── Android Banner ────────────────────────────────────── */}
      {onAndroid && (
        <section className="card" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "12px", flexWrap: "wrap" }}>
          <strong>On Android? Use the HOLEN app instead.</strong>
          <a
            className="btn btn-red btn-sm"
            href="https://github.com/YashasVM/HOLEN/releases/latest"
            target="_blank"
            rel="noreferrer"
          >
            <Smartphone size={14} /> Get Android APK
          </a>
        </section>
      )}

      {/* ── Outdated Script Notice ────────────────────────────── */}
      {outdatedBridge && (
        <section className="card" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "12px", flexWrap: "wrap", background: "color-mix(in srgb, var(--yellow) 24%, var(--surface))" }}>
          <div>
            <strong>Update HOLEN script to v{MIN_BRIDGE_VERSION}</strong>
            <div style={{ fontSize: "13px", color: "var(--muted)" }}>
              You're on v{bridge.version || "1.0.0"} — update in 1 click for the resizable YouTube popup, dark sync &amp; live corner progress bar.
            </div>
          </div>
          <div style={{ display: "flex", gap: "8px" }}>
            <a className="btn btn-red btn-sm" href="/holen-bridge.user.js" target="_blank" rel="noreferrer">
              <Download size={14} /> Update Now
            </a>
            <button type="button" className="btn btn-sm" onClick={() => window.location.reload()}>
              <RefreshCw size={13} /> Reload
            </button>
          </div>
        </section>
      )}

      {/* ── URL Bar (Shown Immediately When Ready) ────────────── */}
      {bridge.connected && (
        <section className="card">
          <form
            className="url-form"
            onSubmit={(e) => {
              e.preventDefault();
              void analyzeUrl(urlInput);
            }}
          >
            <div className="url-input-wrap">
              <input
                className="url-input"
                type="url"
                placeholder="Paste a YouTube link…"
                value={urlInput}
                onChange={(e) => setUrlInput(e.target.value)}
                onPaste={handlePaste}
                autoFocus
                autoComplete="off"
                spellCheck={false}
              />
              {urlInput && (
                <button
                  type="button"
                  className="url-clear"
                  onClick={() => {
                    setUrlInput("");
                    setVideoMeta(null);
                    setPlaylistMeta(null);
                    setErrorMsg(null);
                  }}
                  aria-label="Clear"
                >
                  <X size={16} />
                </button>
              )}
            </div>
            <button type="submit" className="btn btn-red" disabled={analyzing || !urlInput.trim()}>
              {analyzing ? <Loader2 size={16} className="spin" /> : "Go"}
            </button>
          </form>

          <div className="yt-feature-bar">
            <span>
              <strong>Direct YouTube popup:</strong> Click it under any video — pick a size without leaving YouTube.
            </span>
            <span className="yt-mock-actions" aria-hidden="true">
              <span className="yt-mock-pill">👍 Like</span>
              <span className="yt-mock-pill">↗ Share</span>
              <span className="yt-mock-holen">▼ HOLEN</span>
            </span>
          </div>

          {errorMsg && (
            <div className="alert" role="alert">
              <AlertTriangle size={16} style={{ flexShrink: 0, marginTop: "1px" }} />
              <span>{errorMsg}</span>
            </div>
          )}
        </section>
      )}

      {/* ── Clean 2-Step No-Developer-Mode Setup + Trust Box ──── */}
      {needsSetup && (
        <section className="card">
          <div className="setup-head">
            <h1>2-click setup (no Developer Mode)</h1>
            <p>
              HOLEN runs directly in your browser with zero server—and puts a direct{" "}
              <strong>▼ HOLEN</strong> download button right underneath every YouTube video.
            </p>
          </div>

          <div className="yt-feature-bar" style={{ marginTop: 0, marginBottom: "14px" }}>
            <span>
              <strong>Direct YouTube popup included</strong> (no redirect, no copy-pasting)
            </span>
            <span className="yt-mock-actions" aria-hidden="true">
              <span className="yt-mock-pill">👍 Like</span>
              <span className="yt-mock-pill">↗ Share</span>
              <span className="yt-mock-holen">▼ HOLEN</span>
            </span>
          </div>

          <ol className="steps">
            <li className="step">
              <div className="step-left">
                <span className="step-badge">1</span>
                <span>
                  Add <strong>Tampermonkey</strong> from the official {storeInfo.label}{" "}
                  <span style={{ color: "var(--muted)" }}>(skip if you already have Tampermonkey or Violentmonkey)</span>
                </span>
              </div>
              <a className="btn btn-sm" href={storeInfo.url} target="_blank" rel="noreferrer">
                Open Store <ExternalLink size={13} />
              </a>
            </li>

            <li className="step">
              <div className="step-left">
                <span className="step-badge">2</span>
                <span>
                  Click <strong>Install HOLEN</strong>, review the readable code &amp; click <strong>Install</strong>, then reload this tab.
                </span>
              </div>
              <a className="btn btn-red btn-sm" href="/holen-bridge.user.js" target="_blank" rel="noreferrer">
                <Download size={14} /> Install HOLEN
              </a>
            </li>
          </ol>

          <div className="trust-box">
            <div className="trust-title">
              <ShieldCheck size={16} /> 100% open &amp; readable — check it yourself
            </div>
            <p className="trust-desc">
              Every single line of code is plain, readable JavaScript shown before you install. It sends zero cookies,
              zero tracking, and can only talk to YouTube. Not sure? Click <strong>Ask your AI</strong> to audit it in 1 click:
            </p>
            <div className="trust-actions">
              <a className="btn btn-sm btn-chatgpt" href={chatGptAuditUrl} target="_blank" rel="noreferrer">
                <ChatGptLogo size={14} /> Ask your AI
              </a>
              <a className="btn btn-sm" href="/holen-bridge.user.js" target="_blank" rel="noreferrer">
                <Code2 size={13} /> View full code
              </a>
            </div>
          </div>

          {videoAvailable && (
            <div className="video-box">
              <div className="video-caption">
                <span style={{ display: "inline-flex", alignItems: "center", gap: "6px" }}>
                  <PlayCircle size={14} /> Watch how it works
                </span>
                <span>Real screen recording</span>
              </div>
              <video
                src="/setup-guide.mp4"
                controls
                autoPlay
                muted
                loop
                playsInline
                onError={() => setVideoAvailable(false)}
              />
            </div>
          )}

          <div className="setup-footer">
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => {
                pingBridge();
                window.location.reload();
              }}
            >
              <RefreshCw size={13} /> I installed it — Reload
            </button>
          </div>
        </section>
      )}

      {/* ── Video Preview ─────────────────────────────────────── */}
      {videoMeta && (
        <section className="card">
          <div className="preview-head">
            <div className="preview-thumb">
              <img src={videoMeta.thumbnail} alt={videoMeta.title} />
              {videoMeta.duration > 0 && <span className="duration-tag">{fmtDuration(videoMeta.duration)}</span>}
            </div>
            <div>
              <h2 className="preview-title">{videoMeta.title}</h2>
              {videoMeta.uploader && <div className="preview-meta">{videoMeta.uploader}</div>}
            </div>
          </div>

          {videoMeta.audioLanguages.length > 1 && (
            <div className="lang-bar" style={{ marginBottom: "14px" }}>
              <span style={{ display: "inline-flex", alignItems: "center", gap: "6px" }}>
                <Globe size={15} /> Audio track
              </span>
              <select
                className="lang-select"
                value={selectedLang}
                onChange={(e) => setSelectedLang(e.target.value)}
              >
                {videoMeta.audioLanguages.map((lang) => (
                  <option key={lang.code} value={lang.code}>
                    {lang.label}{lang.isDefault ? " (Original)" : ""}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className="format-row">
            {activeOptions.map((opt) => (
              <button
                key={opt.id}
                type="button"
                className={`format-btn ${selectedPreset === opt.id ? "selected" : ""}`}
                disabled={!opt.available}
                onClick={() => setSelectedPreset(opt.id)}
              >
                <div className="format-name">{SIMPLE_LABELS[opt.id]}</div>
                <div className="format-size">{opt.estimatedBytes ? fmtBytes(opt.estimatedBytes) : "—"}</div>
              </button>
            ))}
          </div>

          {selectedOption?.estimatedBytes && selectedOption.estimatedBytes > LARGE_FILE_WARN_BYTES && (
            <div className="warn-note">
              <AlertTriangle size={15} style={{ flexShrink: 0, marginTop: "1px" }} />
              <span>
                Large file ({fmtBytes(selectedOption.estimatedBytes)}). Browser downloads buffer in RAM—for very long 4K
                videos, <strong>1080p</strong> or <code>npx holen-dl</code> is safer.
              </span>
            </div>
          )}

          <button
            type="button"
            className="btn btn-green btn-lg"
            onClick={() => void startVideoDownload(videoMeta, selectedPreset, selectedLang)}
          >
            <Download size={18} /> Download {SIMPLE_LABELS[selectedPreset]}
          </button>
        </section>
      )}

      {/* ── Playlist Picker ───────────────────────────────────── */}
      {playlistMeta && (
        <section className="card">
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
            <h2 className="preview-title" style={{ marginBottom: 0 }}>{playlistMeta.title}</h2>
            {playlistProgress && (
              <span style={{ fontSize: "13px", fontWeight: 800, color: "var(--green)" }}>
                {playlistProgress.done} / {playlistProgress.total} processed
              </span>
            )}
          </div>
          <div className="playlist-bar">
            <div style={{ display: "flex", gap: "6px", flexWrap: "wrap" }}>
              {(["best", "1080p", "720p", "audio", "mp3"] as FormatPreset[]).map((p) => (
                <button
                  key={p}
                  type="button"
                  className={`btn btn-sm ${selectedPreset === p ? "btn-red" : ""}`}
                  onClick={() => setSelectedPreset(p)}
                >
                  {SIMPLE_LABELS[p]}
                </button>
              ))}
            </div>
            <div style={{ display: "flex", gap: "6px" }}>
              {playlistProgress?.running ? (
                <button
                  type="button"
                  className="btn btn-red btn-sm"
                  onClick={() => {
                    playlistCancelRef.current = true;
                    controllersRef.current.forEach((c) => c.abort());
                  }}
                >
                  <X size={14} /> Stop Batch
                </button>
              ) : (
                <button
                  type="button"
                  className="btn btn-green btn-sm"
                  disabled={selectedPlaylistIds.size === 0}
                  onClick={() => void handlePlaylistDownload()}
                >
                  <Download size={14} /> Download {selectedPlaylistIds.size}
                </button>
              )}
            </div>
          </div>

          <div className="playlist-list">
            {playlistMeta.entries.map((entry) => {
              const checked = selectedPlaylistIds.has(entry.id);
              return (
                <div
                  key={entry.id}
                  className="playlist-row"
                  onClick={() =>
                    setSelectedPlaylistIds((prev) => {
                      const next = new Set(prev);
                      if (next.has(entry.id)) next.delete(entry.id);
                      else next.add(entry.id);
                      return next;
                    })
                  }
                >
                  {checked ? <CheckSquare size={16} /> : <Square size={16} />}
                  <img src={entry.thumbnail} alt="" loading="lazy" />
                  <span className="playlist-row-title">{entry.title}</span>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* ── Downloads Queue ───────────────────────────────────── */}
      {jobs.length > 0 && (
        <section className="card">
          <div className="queue-head">
            <span>Downloads</span>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => setJobs((prev) => prev.filter((j) => j.status === "downloading" || j.status === "muxing"))}
            >
              Clear
            </button>
          </div>
          <div className="queue-list">
            {jobs.map((job) => (
              <div key={job.id} className="job-card">
                <img className="job-thumb" src={job.thumbnail} alt="" />
                <div style={{ minWidth: 0 }}>
                  <div className="job-title">{job.title}</div>
                  <div className="job-meta">
                    {job.formatLabel} · {job.detail}
                  </div>
                  <div className="progress-track">
                    <div
                      className={`progress-fill ${job.status === "done" ? "done" : job.status === "error" ? "error" : ""}`}
                      style={{ width: `${job.progress}%` }}
                    />
                  </div>
                </div>
                <div style={{ display: "flex", gap: "6px" }}>
                  {(job.status === "downloading" || job.status === "muxing") && (
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => controllersRef.current.get(job.id)?.abort()}
                    >
                      <X size={14} />
                    </button>
                  )}
                  {job.status === "done" && job.blobBytes && job.filename && job.mimeType && (
                    <button
                      type="button"
                      className="btn btn-green btn-sm"
                      onClick={() => saveBytesToDisk(job.blobBytes!, job.filename!, job.mimeType!)}
                    >
                      <Download size={14} />
                    </button>
                  )}
                  {job.status !== "downloading" && job.status !== "muxing" && (
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => setJobs((prev) => prev.filter((j) => j.id !== job.id))}
                    >
                      <Trash2 size={14} />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* ── Always-Visible Transparency Footer ────────────────── */}
      <footer className="footer">
        <div className="footer-links">
          <a className="btn btn-sm" href="https://github.com/YashasVM/HOLEN" target="_blank" rel="noreferrer">
            <Github size={13} /> GitHub
          </a>
          <a className="btn btn-sm" href="/holen-bridge.user.js" target="_blank" rel="noreferrer">
            <Code2 size={13} /> View Code
          </a>
          <a className="btn btn-sm btn-chatgpt" href={chatGptAuditUrl} target="_blank" rel="noreferrer">
            <ChatGptLogo size={13} /> Ask your AI
          </a>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => {
              setShowSetup(false);
              setShowUninstall((u) => !u);
            }}
          >
            <Trash2 size={13} /> Uninstall
          </button>
        </div>
        <span>HOLEN · Runs 100% in your browser · Open-source · Zero server</span>
      </footer>
    </main>
  );
}

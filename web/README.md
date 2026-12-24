# HOLEN Serverless Web: [holen.yash0.in](https://holen.yash0.in)

A 100% static, **$0/month** HOLEN website hosted on Cloudflare that runs entirely in the user's browser. There is no download server, no database, no auth, no bandwidth limits, and no datacenter IP bans.

**Live:** [https://holen.yash0.in](https://holen.yash0.in) | **Mirror:** [https://holen-web.yvm.workers.dev](https://holen-web.yvm.workers.dev) | **Release:** [`web-v1.5.0`](https://github.com/YashasVM/HOLEN/releases/tag/web-v1.5.0)

## Architecture

```mermaid
flowchart TB
    subgraph CF["Cloudflare Free Tier (Static Files Only)"]
        UI["HOLEN Web App (React + Vite)"]
        US["holen-bridge.user.js (v1.5.0)"]
        VER["version.json (Update Manifest)"]
        EXT["holen-extension.zip (Optional MV3)"]
    end

    subgraph BROWSER["User Browser (100% Local Processing)"]
        YT["YouTube / Shorts Tab"]
        BRIDGE["HOLEN Bridge (Userscript or Extension)"]
        IFRAME["Centered Inline Modal (?embed=1)"]
        EXTRACTOR["InnerTube Extractor (VISIONOS HLS / ANDROID_VR / IOS)"]
        DL["6-Way Parallel Segment & Range Downloader"]
        FFMPEG["@ffmpeg/core WASM (Remux + MP3 + Cover Art Tags)"]
    end

    subgraph GOOGLE["YouTube Infrastructure"]
        API["youtube.com/youtubei/v1/player"]
        CDN["googlevideo.com & i.ytimg.com"]
    end

    UI --> IFRAME
    VER -.->|"Every 3h update check"| BRIDGE
    YT -->|"Click ▼ HOLEN"| BRIDGE
    BRIDGE <-->|"postMessage (progress, cancel, auto-hide)"| IFRAME
    IFRAME --> EXTRACTOR
    EXTRACTOR -->|"GM_xmlhttpRequest / MV3 Fetch"| API
    DL -->|"6x Concurrent Streams (User IP)"| CDN
    DL --> FFMPEG
    FFMPEG -->|"Blob Download"| SAVE["Local Disk"]
```

## How it works

1. **Static Cloudflare app (`web/`)**: Serves the HOLEN Bauhaus UI (light and dark mode), YouTube InnerTube extractor (`VISIONOS` HLS primary with `ANDROID_VR` and `IOS` fallbacks), 6-stream parallel segment/range downloader, and pre-warmed in-browser `@ffmpeg/core` WASM remuxer and MP3 encoder with automatic **title, artist, and thumbnail cover art** embedding.
2. **Thin Open-Source Browser Bridge**: Gives the browser CORS-free access to YouTube from the **user's own residential IP** and injects a direct **`▼ HOLEN`** button on YouTube watch pages and a compact **`▼`** button on Shorts:
   - **1-Click Userscript** (`public/holen-bridge.user.js`): Works in Chrome, Brave, Edge, Firefox, and Safari (via Tampermonkey, Violentmonkey, or Userscripts) with no Developer Mode required.
   - **Optional Native MV3 Extension** (`extension/`, auto-packaged to `public/holen-extension.zip` on build): Works in Chrome, Brave, Edge, and Firefox, adds a toolbar popup, and uses scoped `declarativeNetRequest` rules.

## Extraction & media pipeline

```mermaid
flowchart LR
    URL["YouTube URL / Playlist"] --> VIS["Fetch Visitor Data (sw.js_data)"]
    VIS --> IT["InnerTube Player API"]
    IT -->|"Primary"| HLS["VISIONOS HLS Manifest (4K VP9 / 1080p H.264 / AAC)"]
    IT -->|"Fallback"| DIRECT["ANDROID_VR / IOS Adaptive Streams"]
    HLS --> LANG["Select Original Audio Track (DEFAULT=YES)"]
    DIRECT --> LANG
    LANG --> PAR["6-Way Parallel Downloader"]
    PAR -->|"Video + Audio"| MUX["FFmpeg Copy Remux (-c copy +faststart)"]
    PAR -->|"Audio (M4A)"| M4A["FFmpeg M4A Package + Cover Art & Tags"]
    PAR -->|"MP3"| MP3["FFmpeg MP3 VBR + ID3v2.3 Cover Art & Tags"]
    MUX --> OUT["Saved File"]
    M4A --> OUT
    MP3 --> OUT
```

## Key Features (`v1.5.0`)

- **Centered, draggable, resizable YouTube inline popup** (`?embed=1`) that persists your resized dimensions, supports `Esc` to close, and includes a **`-`** minimize button with a compact bottom-right restore tab.
- **Auto-hiding workflow:** Starting any download automatically hides the modal into a live bottom-right progress bar (with **Cancel**), which fades out cleanly 3.5 seconds after saving.
- **Automatic YouTube update popup:** Polls `https://holen.yash0.in/version.json` every 3 hours via `GM_xmlhttpRequest` and shows a 1-click **Update Now / Later** notification directly on YouTube (plus an in-embed update banner for older versions).
- **Dark mode auto-sync:** Detects YouTube's dark mode (`?theme=dark`) automatically plus a light/dark toggle on `holen.yash0.in`.
- **Multi-language audio selector:** Prefers the `DEFAULT=YES` original audio track automatically and exposes a language picker for dubbed videos.
- **Playlist batch downloader & 4K RAM guard:** Live batch counter, **Stop Batch** button, and memory warning above 1.2 GiB.
- **Transparency built in:** Plain readable userscript code, 1-click **Ask your AI** audit prompt, real walkthrough video (`public/setup-guide.mp4`), and 2-click uninstall guide.

## Deploy to Cloudflare (Free Tier)

```bash
cd web
npm install
npm run build
npx wrangler pages deploy dist --project-name holen --branch main
# Optional Workers Static Assets mirror:
npx wrangler deploy
```

## Local development & tests

```bash
cd web
npm install
npm run test:extractor
npm run package:ext
npm run dev
```

Open `http://localhost:5173`. Install `/holen-bridge.user.js` in Tampermonkey or Violentmonkey (or load `web/extension/` as an unpacked extension) and the page connects automatically.

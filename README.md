# HOLEN

Private, on-device downloads in your browser, on Android, or in your terminal.

## Pick your tool

### Web: [holen.yash0.in](https://holen.yash0.in)

A 100% serverless YouTube downloader that runs completely in your browser. There is no backend download server, no account, and no bandwidth cap, so downloads run directly at your full residential connection speed.

**[Open holen.yash0.in](https://holen.yash0.in)** | [Latest Web Release (`web-v1.5.0`)](https://github.com/YashasVM/HOLEN/releases/tag/web-v1.5.0) | [Web setup & self-hosting](web/README.md) | [Mirror](https://holen-web.yvm.workers.dev)

#### How it works (zero server backend)

```mermaid
flowchart LR
    YT["YouTube / Shorts"] -->|"Click ▼ HOLEN"| POP["Centered Popup (holen.yash0.in)"]
    POP -->|"Extract streams via local bridge"| YTAPI["YouTube (Your IP)"]
    YTAPI -->|"6x Parallel HLS / Range Download"| DL["In-Browser Downloader"]
    DL -->|"Remux / Transcode + Cover Art & Tags"| FFMPEG["ffmpeg.wasm (Pre-warmed)"]
    FFMPEG -->|"Direct Save"| DISK["Your Downloads Folder"]
```

- **Zero backend servers:** [holen.yash0.in](https://holen.yash0.in) only serves static HTML, CSS, and JavaScript from Cloudflare's free tier. Every byte of video and audio moves straight from YouTube to your browser.
- **2-click setup (no Developer Mode):** Install Tampermonkey (or Violentmonkey) from your browser's official store and click **Install HOLEN** on [holen.yash0.in](https://holen.yash0.in). An optional native MV3 extension (`holen-extension.zip`) is also available in [Releases](https://github.com/YashasVM/HOLEN/releases/tag/web-v1.5.0).
- **Direct `▼ HOLEN` button on YouTube & Shorts:** Injected right next to Like and Share (and as a compact `▼` button on Shorts). Opens a centered, draggable, resizable popup directly inside YouTube with no redirects or copy-pasting.
- **Auto-hiding workflow & minimize tab:** Picking a format automatically hides the popup so you stay on your video while a live bottom-right progress bar (with **Cancel**) tracks the download and fades out automatically once saved. Click **`-`** to minimize into a bottom-right restore tab or press **`Esc`** to close, and HOLEN remembers your resized popup size.
- **Up to 4K video, M4A audio & MP3 with cover art:** Parallel 6-stream downloading paired with pre-warmed in-browser FFmpeg remuxing and transcoding that automatically embeds **title, artist, and YouTube thumbnail cover art** into MP3 and M4A files.
- **Multi-language audio tracks:** Automatically selects the original audio track on dubbed videos and shows a language picker when multiple tracks exist.
- **Playlists & 4K RAM guard:** Batch download selected videos from any YouTube playlist with a live counter and **Stop Batch** button, plus a browser memory warning for >1.2 GiB 4K files.
- **Dark mode auto-sync:** Matches YouTube's dark or light theme automatically and includes a manual theme toggle on [holen.yash0.in](https://holen.yash0.in).
- **Automatic update alerts on YouTube:** Checks for new releases in the background and shows a 1-click update popup right on YouTube whenever an update is available, so you never have to visit the main site to stay current.
- **100% open & auditable:** Every line of the userscript is plain, readable JavaScript with a 1-click **Ask your AI** safety audit button and 2-click uninstall instructions.

#### In-YouTube download flow

```mermaid
sequenceDiagram
    participant U as You on YouTube
    participant B as HOLEN Bridge (Userscript / MV3)
    participant A as HOLEN Popup (holen.yash0.in)
    participant F as ffmpeg.wasm

    U->>B: Click "▼ HOLEN" under video
    B->>A: Open centered resizable modal (auto dark/light sync)
    A->>F: Pre-warm FFmpeg WASM in background
    U->>A: Pick quality (Best/4K, 1080p, 720p, Audio, MP3)
    A->>B: Auto-hide modal & show bottom-right progress bar
    A->>B: Fetch 6 parallel media streams via local bridge
    A->>F: Remux MP4/M4A or transcode MP3 + embed cover art
    F->>U: Save file directly to disk
    B->>U: Show "Saved" then fade out progress bar automatically
```

---

### Android

Share or paste a link, choose a format, and save it to your folder. HOLEN is a native Kotlin app with no account, analytics, or hosted download server.

[Download the universal APK](https://github.com/YashasVM/HOLEN/releases/download/android-v5.0.0/HOLEN-v5.0.0-universal.apk) | [Android setup](prod/android/README.md)

---

### Terminal

For a fast interactive downloader powered by `yt-dlp`:

```bash
npx holen-dl
```

Choose quality, resolution, MP4/MKV/MP3, and download. Source: [yt-cmd](https://github.com/YashasVM/yt-cmd).

---

## Privacy first

Downloads stay on your device. No download traffic passes through a HOLEN server, and no cookies, passwords, or tracking analytics are collected. HOLEN does not bypass DRM, accounts, age gates, access controls, or source-platform terms.

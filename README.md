# HOLEN

Private, on-device downloads—in your browser, on Android, or in your terminal.

## Pick your tool

### Web — [holen.yash0.in](https://holen.yash0.in)

100% serverless YouTube downloader that runs completely in your browser—no backend server, no accounts, no bandwidth bottlenecks, and full residential download speeds.

**[Open holen.yash0.in](https://holen.yash0.in)** · [Latest Web Release (`web-v1.5.0`)](https://github.com/YashasVM/HOLEN/releases/tag/web-v1.5.0) · [Web setup & self-hosting](web/README.md) · [Mirror](https://holen-web.yvm.workers.dev)

- **2-click setup (no Developer Mode):** Install Tampermonkey (or Violentmonkey) from your browser's official store and click **Install HOLEN** on [holen.yash0.in](https://holen.yash0.in). An optional native MV3 extension (`holen-extension.zip`) is also available in [Releases](https://github.com/YashasVM/HOLEN/releases/tag/web-v1.5.0).
- **Direct `▼ HOLEN` button on YouTube & Shorts:** Appears right next to Like and Share (and a compact `▼` button on Shorts). Opens a centered, draggable, resizable popup directly inside YouTube—no redirecting or copy-pasting links.
- **Auto-hiding popup, minimize tab & corner progress bar:** Picking a format automatically hides the popup so you stay on your video while a live bottom-right progress bar (with **Cancel**) tracks the download and fades out automatically once saved. Press **`—`** to minimize to a bottom-right restore tab or **`Esc`** to close, and HOLEN remembers your resized popup dimensions.
- **Up to 4K video, M4A audio & MP3 with cover art:** Parallel 6-stream downloading + pre-warmed in-browser FFmpeg remuxing/transcoding that automatically embeds **title, artist, and YouTube thumbnail artwork** into MP3 and M4A files.
- **Multi-language audio tracks:** Automatically selects the original audio track on dubbed videos and provides a language picker when multiple tracks are available.
- **Playlists & 4K RAM guard:** Select multiple videos from any YouTube playlist with a live batch counter and **Stop Batch** button, plus a browser memory warning for >1.2 GiB 4K files.
- **Dark mode auto-sync:** Automatically matches YouTube's dark/light theme and includes a theme toggle on `holen.yash0.in`.
- **Automatic update alerts on YouTube:** Checks for new releases in the background and shows a 1-click update popup right on YouTube whenever an update is available.
- **100% open & auditable:** Every line of the userscript is plain, readable JavaScript with a 1-click **Ask your AI** safety audit button and 2-click uninstall instructions.

### Android

Share or paste a link, choose a format, and save it to your folder. HOLEN is a native Kotlin app with no account, analytics, or hosted download server.

[Download the universal APK](https://github.com/YashasVM/HOLEN/releases/download/android-v5.0.0/HOLEN-v5.0.0-universal.apk) · [Android setup](prod/android/README.md)

### Terminal

For a fast interactive downloader powered by `yt-dlp`:

```bash
npx holen-dl
```

Choose quality, resolution, MP4/MKV/MP3, and download. Source: [yt-cmd](https://github.com/YashasVM/yt-cmd).

## Privacy first

Downloads stay on your device. HOLEN does not bypass DRM, accounts, age gates, access controls, or source-platform terms.

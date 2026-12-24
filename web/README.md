# HOLEN Serverless Web — [holen.yash0.in](https://holen.yash0.in)

100% static, **$0/month** HOLEN website hosted on Cloudflare that runs entirely in the user's browser—no download server, no database, no auth, no bandwidth limits, and no datacenter IP bans.

**Live:** [https://holen.yash0.in](https://holen.yash0.in) · **Mirror:** [https://holen-web.yvm.workers.dev](https://holen-web.yvm.workers.dev)

## How it works

1. **Static Cloudflare app (`web/`)** — Serves the HOLEN Bauhaus UI (light & dark mode), YouTube InnerTube extractor (`VISIONOS` HLS primary with `ANDROID_VR` / `IOS` fallbacks), 6-stream parallel segment/range downloader, and pre-warmed in-browser `@ffmpeg/core` WASM remuxer / MP3 encoder with automatic **title, artist, and thumbnail cover art** embedding.
2. **Thin Open-Source Browser Bridge** — Gives the browser CORS-free access to YouTube from the **user's own residential IP** and injects a direct **`▼ HOLEN`** button on YouTube watch pages and a compact **`▼`** button on Shorts:
   - **1-Click Userscript** (`public/holen-bridge.user.js`) — Works in Chrome, Brave, Edge, Firefox, and Safari (via Tampermonkey / Violentmonkey / Userscripts) with no Developer Mode required.
   - **Optional Native MV3 Extension** (`extension/`, auto-packaged to `public/holen-extension.zip` on build) — Works in Chrome, Brave, Edge, and Firefox, adds a toolbar popup, and uses scoped `declarativeNetRequest` rules.

## Key Features (`v1.5.0`)

- **Centered, draggable, resizable YouTube inline popup** (`?embed=1`) that persists your resized dimensions, supports `Esc` to close, and includes a **`—`** minimize button with a compact bottom-right restore tab.
- **Auto-hiding workflow:** Starting any download automatically hides the modal into a live bottom-right progress bar (with **Cancel**), which fades out cleanly once saved.
- **Automatic YouTube update popup:** Polls `https://holen.yash0.in/version.json` every 3 hours and shows a 1-click **Update Now / Later** notification directly on YouTube (plus an in-embed update banner for older versions).
- **Dark mode auto-sync:** Detects YouTube's dark mode (`?theme=dark`) automatically + light/dark toggle on `holen.yash0.in`.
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

Open `http://localhost:5173`. Install `/holen-bridge.user.js` in Tampermonkey/Violentmonkey (or load `web/extension/` as an unpacked extension) and the page connects automatically.

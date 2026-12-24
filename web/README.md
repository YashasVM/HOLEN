# HOLEN Serverless Web (Cloudflare Pages + Browser Plugin)

100% static, **$0/month** HOLEN website that runs entirely in the user's browser—no server, no database, no Clerk auth, no bandwidth limits, and no YouTube datacenter IP bans.

## How it works

1. **Static Cloudflare Pages app (`web/`)** — Serves the HOLEN Bauhaus UI, YouTube InnerTube extractor, 6-stream parallel range downloader, and in-browser `ffmpeg.wasm` MP4 muxer / MP3 converter.
2. **Thin Browser Plugin** — Gives the browser CORS-free access to YouTube from the **user's own residential IP** and injects a 1-click **`▼ HOLEN`** button under every YouTube video:
   - **1-Click Userscript** (`/holen-bridge.user.js`) — Works in Chrome, Brave, Edge, Firefox, and Safari (via Violentmonkey / Tampermonkey / Userscripts).
   - **Native MV3 Extension** (`extension/`, auto-packaged to `/holen-extension.zip` on build) — Works in Chrome, Brave, Edge, and Firefox, adds a toolbar popup with 1-click format buttons, and registers a scoped session `declarativeNetRequest` rule so video chunks download via **native browser `fetch()` (HTTP/3 QUIC, zero IPC overhead)**.

## Deploy to Cloudflare Pages (Free Tier — 30 seconds)

1. Push this repo to GitHub and open **Cloudflare Dashboard → Workers & Pages → Create → Pages → Connect to Git**.
2. Set:
   - **Root directory:** `web`
   - **Build command:** `npm run build`
   - **Build output directory:** `dist`
3. Click **Save and Deploy** (no environment variables needed!).

Or deploy directly via CLI:

```bash
cd web
npm install
npm run build
npx wrangler pages deploy dist --project-name holen
```

## Local development

```bash
cd web
npm install
npm run package:ext
npm run dev
```

Open `http://localhost:5173`. Load `web/extension/` as an unpacked extension (or install `/holen-bridge.user.js` in Violentmonkey) and the page auto-connects immediately.

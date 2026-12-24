/* HOLEN MV3 Background Service Worker
 * - Strictly allowlisted YouTube/googlevideo fetches (never an open proxy)
 * - Scoped session-level declarativeNetRequest CORS rule for full-speed native fetch()
 * - Remembers the active HOLEN web app origin for 1-click YouTube integration
 */

const api = typeof browser !== "undefined" ? browser : chrome;

const ALLOWED_HOST_PATTERNS = [
  /^([a-z0-9-]+\.)?youtube\.com$/i,
  /^youtu\.be$/i,
  /^[a-z0-9-]+\.googlevideo\.com$/i,
  /^([a-z0-9-]+\.)?ytimg\.com$/i,
];

const DNR_RULE_ID_BASE = 4100;
const registeredHosts = new Set();

function isAllowedMediaUrl(rawUrl) {
  try {
    const u = new URL(rawUrl);
    if (u.protocol !== "https:") return false;
    return ALLOWED_HOST_PATTERNS.some((re) => re.test(u.hostname));
  } catch {
    return false;
  }
}

function isTrustedHolenOrigin(origin) {
  try {
    const u = new URL(origin);
    return (
      u.protocol === "https:" ||
      u.hostname === "localhost" ||
      u.hostname === "127.0.0.1"
    );
  } catch {
    return false;
  }
}

// Register a session-scoped DNR rule allowing ONLY the active HOLEN hostname
// to read googlevideo.com streams directly via native browser fetch() (HTTP/3, zero IPC).
async function ensureCorsRuleForHost(hostname) {
  if (!hostname || registeredHosts.has(hostname)) return true;
  if (!api.declarativeNetRequest?.updateSessionRules) return false;

  registeredHosts.add(hostname);
  const domains = Array.from(registeredHosts);

  const rules = [
    {
      id: DNR_RULE_ID_BASE,
      priority: 1,
      action: {
        type: "modifyHeaders",
        responseHeaders: [
          { header: "Access-Control-Allow-Origin", operation: "set", value: "*" },
          { header: "Access-Control-Allow-Methods", operation: "set", value: "GET, HEAD, OPTIONS" },
          { header: "Access-Control-Allow-Headers", operation: "set", value: "*" },
          { header: "Access-Control-Expose-Headers", operation: "set", value: "Content-Length, Content-Range, Content-Type" },
        ],
      },
      condition: {
        initiatorDomains: domains,
        requestDomains: ["googlevideo.com", "ytimg.com"],
        resourceTypes: ["xmlhttprequest"],
      },
    },
  ];

  try {
    await api.declarativeNetRequest.updateSessionRules({
      removeRuleIds: [DNR_RULE_ID_BASE],
      addRules: rules,
    });
    return true;
  } catch (err) {
    console.warn("[HOLEN] DNR session rule failed, will fall back to bridge bytes:", err);
    registeredHosts.delete(hostname);
    return false;
  }
}

function arrayBufferToBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  let binary = "";
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

api.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || message.ns !== "holen") return false;

  (async () => {
    try {
      if (message.type === "REGISTER_APP") {
        const origin = message.origin;
        if (!isTrustedHolenOrigin(origin)) {
          sendResponse({ ok: false, error: "Untrusted origin" });
          return;
        }
        const hostname = new URL(origin).hostname;
        const directFetch = await ensureCorsRuleForHost(hostname);
        await api.storage.local.set({ holenOrigin: origin });
        sendResponse({ ok: true, directFetch, version: api.runtime.getManifest().version });
        return;
      }

      if (message.type === "GET_APP_ORIGIN") {
        const stored = await api.storage.local.get("holenOrigin");
        sendResponse({ ok: true, origin: stored.holenOrigin || "" });
        return;
      }

      if (message.type === "OPEN_IN_HOLEN") {
        const stored = await api.storage.local.get("holenOrigin");
        const base = message.origin || stored.holenOrigin;
        if (!base || !isTrustedHolenOrigin(base)) {
          sendResponse({ ok: false, error: "Visit your HOLEN website once to connect the plugin." });
          return;
        }
        const target = new URL(base);
        if (message.videoUrl) target.searchParams.set("url", message.videoUrl);
        if (message.format) target.searchParams.set("format", message.format);
        if (message.auto) target.searchParams.set("auto", "1");
        await api.tabs.create({ url: target.toString() });
        sendResponse({ ok: true });
        return;
      }

      if (message.type === "FETCH_JSON") {
        if (!isAllowedMediaUrl(message.url)) {
          sendResponse({ ok: false, status: 403, error: "Blocked host" });
          return;
        }
        const res = await fetch(message.url, {
          method: message.method || "GET",
          headers: message.headers || {},
          body: message.body ? (typeof message.body === "string" ? message.body : JSON.stringify(message.body)) : undefined,
          credentials: "omit",
        });
        const text = await res.text();
        let data = null;
        try {
          data = JSON.parse(text);
        } catch {
          data = text;
        }
        sendResponse({ ok: res.ok, status: res.status, data });
        return;
      }

      if (message.type === "FETCH_BYTES") {
        if (!isAllowedMediaUrl(message.url)) {
          sendResponse({ ok: false, status: 403, error: "Blocked host" });
          return;
        }
        const res = await fetch(message.url, {
          method: "GET",
          headers: message.headers || {},
          credentials: "omit",
        });
        if (!res.ok) {
          sendResponse({ ok: false, status: res.status, error: `HTTP ${res.status}` });
          return;
        }
        const buf = await res.arrayBuffer();
        sendResponse({
          ok: true,
          status: res.status,
          base64: arrayBufferToBase64(buf),
          byteLength: buf.byteLength,
          contentType: res.headers.get("content-type") || "",
        });
        return;
      }

      if (message.type === "NATIVE_DOWNLOAD") {
        if (!isAllowedMediaUrl(message.url)) {
          sendResponse({ ok: false, error: "Blocked host" });
          return;
        }
        const downloadId = await api.downloads.download({
          url: message.url,
          filename: message.filename || undefined,
          saveAs: false,
        });
        sendResponse({ ok: true, downloadId });
        return;
      }

      sendResponse({ ok: false, error: "Unknown message type" });
    } catch (err) {
      sendResponse({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  })();

  return true;
});

/* HOLEN Content Script — Connects the static HOLEN web app to the MV3 extension.
 * Only activates on pages carrying <meta name="holen-app" content="serverless-v1">.
 */
(() => {
  const api = typeof browser !== "undefined" ? browser : chrome;
  let initialized = false;
  let bridgeInfo = { mode: "extension", version: "1.0.0", directFetch: true };

  function isHolenPage() {
    const meta = document.querySelector('meta[name="holen-app"]');
    return meta?.getAttribute("content") === "serverless-v1";
  }

  function announceReady() {
    document.documentElement.dataset.holenBridge = bridgeInfo.mode;
    document.documentElement.dataset.holenBridgeVersion = bridgeInfo.version;
    document.documentElement.dataset.holenDirectFetch = bridgeInfo.directFetch ? "1" : "0";
    window.postMessage(
      {
        source: "holen-bridge",
        type: "READY",
        mode: bridgeInfo.mode,
        version: bridgeInfo.version,
        directFetch: bridgeInfo.directFetch,
      },
      window.location.origin
    );
  }

  function base64ToArrayBuffer(b64) {
    const binary = atob(b64);
    const len = binary.length;
    const bytes = new Uint8Array(len);
    for (let i = 0; i < len; i++) bytes[i] = binary.charCodeAt(i);
    return bytes.buffer;
  }

  async function activate() {
    if (initialized || !isHolenPage()) return;
    initialized = true;

    try {
      const reg = await api.runtime.sendMessage({
        ns: "holen",
        type: "REGISTER_APP",
        origin: window.location.origin,
      });
      if (reg?.ok) {
        bridgeInfo = {
          mode: "extension",
          version: reg.version || "1.0.0",
          directFetch: Boolean(reg.directFetch),
        };
      }
    } catch (err) {
      console.warn("[HOLEN] Extension registration warning:", err);
    }

    announceReady();

    window.addEventListener("message", async (event) => {
      if (event.origin !== window.location.origin) return;
      if (event.source !== window && event.source !== window.wrappedJSObject) return;
      const msg = event.data;
      if (!msg || msg.source !== "holen-app") return;

      if (msg.type === "PING") {
        announceReady();
        return;
      }

      if (msg.type === "FETCH_JSON") {
        const res = await api.runtime.sendMessage({
          ns: "holen",
          type: "FETCH_JSON",
          url: msg.url,
          method: msg.method,
          headers: msg.headers,
          body: msg.body,
        });
        window.postMessage(
          {
            source: "holen-bridge",
            id: msg.id,
            ok: Boolean(res?.ok),
            status: res?.status || 0,
            data: res?.data ?? null,
            error: res?.error,
          },
          window.location.origin
        );
        return;
      }

      if (msg.type === "FETCH_BYTES") {
        const res = await api.runtime.sendMessage({
          ns: "holen",
          type: "FETCH_BYTES",
          url: msg.url,
          headers: msg.headers,
        });
        if (res?.ok && res.base64) {
          const buffer = base64ToArrayBuffer(res.base64);
          window.postMessage(
            {
              source: "holen-bridge",
              id: msg.id,
              ok: true,
              status: res.status || 200,
              buffer,
              contentType: res.contentType || "",
            },
            window.location.origin,
            [buffer]
          );
        } else {
          window.postMessage(
            {
              source: "holen-bridge",
              id: msg.id,
              ok: false,
              status: res?.status || 0,
              error: res?.error || "Byte fetch failed",
            },
            window.location.origin
          );
        }
        return;
      }

      if (msg.type === "NATIVE_DOWNLOAD") {
        const res = await api.runtime.sendMessage({
          ns: "holen",
          type: "NATIVE_DOWNLOAD",
          url: msg.url,
          filename: msg.filename,
        });
        window.postMessage(
          {
            source: "holen-bridge",
            id: msg.id,
            ok: Boolean(res?.ok),
            downloadId: res?.downloadId,
            error: res?.error,
          },
          window.location.origin
        );
      }
    });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", activate, { once: true });
  } else {
    activate();
  }
})();

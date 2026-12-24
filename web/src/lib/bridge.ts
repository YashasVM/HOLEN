export type BridgeMode = "extension" | "userscript" | null;

export const MIN_BRIDGE_VERSION = "1.1.0";

export function isBridgeOutdated(version: string): boolean {
  const parse = (v: string) => v.split(".").map((n) => parseInt(n, 10) || 0);
  const a = parse(version);
  const b = parse(MIN_BRIDGE_VERSION);
  for (let i = 0; i < 3; i++) {
    if ((a[i] || 0) < (b[i] || 0)) return true;
    if ((a[i] || 0) > (b[i] || 0)) return false;
  }
  return false;
}

export interface BridgeState {
  connected: boolean;
  mode: BridgeMode;
  version: string;
  directFetch: boolean;
}

export interface JsonFetchOptions {
  method?: "GET" | "POST";
  headers?: Record<string, string>;
  body?: unknown;
}

type PendingRequest = {
  resolve: (value: any) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
};

let state: BridgeState = {
  connected: false,
  mode: null,
  version: "",
  directFetch: false,
};

const listeners = new Set<(s: BridgeState) => void>();
const pending = new Map<string, PendingRequest>();
let initialized = false;
let reqSeq = 0;

function emit() {
  const snapshot = { ...state };
  listeners.forEach((fn) => fn(snapshot));
}

function readDatasetBridge() {
  if (typeof document === "undefined") return;
  const ds = document.documentElement.dataset;
  if (ds.holenBridge === "extension" || ds.holenBridge === "userscript") {
    const next: BridgeState = {
      connected: true,
      mode: ds.holenBridge,
      version: ds.holenBridgeVersion || "1.0.0",
      directFetch: ds.holenDirectFetch === "1",
    };
    if (
      next.connected !== state.connected ||
      next.mode !== state.mode ||
      next.directFetch !== state.directFetch
    ) {
      state = next;
      emit();
    }
  }
}

export function initBridgeListener(): void {
  if (initialized || typeof window === "undefined") return;
  initialized = true;

  readDatasetBridge();

  window.addEventListener("message", (event) => {
    if (event.source !== window) return;
    const msg = event.data;
    if (!msg || msg.source !== "holen-bridge") return;

    if (msg.type === "READY") {
      state = {
        connected: true,
        mode: msg.mode === "extension" ? "extension" : "userscript",
        version: String(msg.version || "1.0.0"),
        directFetch: Boolean(msg.directFetch),
      };
      emit();
      return;
    }

    if (msg.id && pending.has(msg.id)) {
      const req = pending.get(msg.id)!;
      pending.delete(msg.id);
      clearTimeout(req.timer);
      if (msg.ok) {
        req.resolve(msg);
      } else {
        req.reject(new Error(msg.error || `Bridge request failed (HTTP ${msg.status || 0})`));
      }
    }
  });

  // Ping immediately + a few retries for late-injecting userscripts
  const ping = () => {
    readDatasetBridge();
    window.postMessage({ source: "holen-app", type: "PING" }, window.location.origin);
  };
  ping();
  setTimeout(ping, 250);
  setTimeout(ping, 900);
  setTimeout(ping, 2000);
}

export function getBridgeState(): BridgeState {
  return { ...state };
}

export function subscribeBridge(cb: (s: BridgeState) => void): () => void {
  initBridgeListener();
  listeners.add(cb);
  cb({ ...state });
  return () => {
    listeners.delete(cb);
  };
}

export function pingBridge(): void {
  initBridgeListener();
  readDatasetBridge();
  window.postMessage({ source: "holen-app", type: "PING" }, window.location.origin);
}

function sendBridgeRequest(payload: Record<string, unknown>, timeoutMs = 45_000, signal?: AbortSignal): Promise<any> {
  if (!state.connected) {
    return Promise.reject(new Error("HOLEN Plugin is not connected. Install the plugin above to download."));
  }
  if (signal?.aborted) {
    return Promise.reject(new DOMException("Aborted", "AbortError"));
  }

  const id = `req_${++reqSeq}_${Date.now()}`;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(id);
      reject(new Error("Request timed out in HOLEN Plugin."));
    }, timeoutMs);

    const onAbort = () => {
      if (pending.has(id)) {
        pending.delete(id);
        clearTimeout(timer);
        reject(new DOMException("Aborted", "AbortError"));
      }
    };
    signal?.addEventListener("abort", onAbort, { once: true });

    pending.set(id, {
      resolve: (val) => {
        signal?.removeEventListener("abort", onAbort);
        resolve(val);
      },
      reject: (err) => {
        signal?.removeEventListener("abort", onAbort);
        reject(err);
      },
      timer,
    });

    window.postMessage({ source: "holen-app", id, ...payload }, window.location.origin);
  });
}

export async function bridgeFetchJson<T = any>(
  url: string,
  options: JsonFetchOptions = {},
  signal?: AbortSignal
): Promise<T> {
  const res = await sendBridgeRequest(
    {
      type: "FETCH_JSON",
      url,
      method: options.method || "GET",
      headers: options.headers || {},
      body: options.body,
    },
    30_000,
    signal
  );
  return res.data as T;
}

/**
 * Fetches binary media bytes at maximum speed:
 * - In MV3 Extension mode with scoped DNR CORS rule (directFetch=true), uses
 *   native browser fetch() directly (HTTP/3 QUIC, zero IPC overhead).
 * - Automatically falls back to zero-copy bridge transfer (Userscript GM_xmlhttpRequest
 *   or Extension background fetch) if direct fetch is unavailable or blocked.
 */
export async function bridgeFetchBytes(
  url: string,
  signal?: AbortSignal
): Promise<Uint8Array> {
  if (state.directFetch) {
    try {
      const res = await fetch(url, {
        method: "GET",
        mode: "cors",
        credentials: "omit",
        signal,
      });
      if (res.ok) {
        const buf = await res.arrayBuffer();
        return new Uint8Array(buf);
      }
    } catch (err) {
      if (signal?.aborted) throw err;
      // Disable directFetch for the rest of the session if CORS rule wasn't active
      state = { ...state, directFetch: false };
      emit();
    }
  }

  const res = await sendBridgeRequest(
    {
      type: "FETCH_BYTES",
      url,
    },
    90_000,
    signal
  );
  if (res.buffer && typeof res.buffer.byteLength === "number") {
    return new Uint8Array(res.buffer);
  }
  throw new Error("Empty binary response from plugin bridge.");
}

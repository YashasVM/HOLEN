/* HOLEN YouTube Button — Injects a clean Bauhaus "▼ HOLEN" button on YouTube watch & Shorts pages. */
(() => {
  const api = typeof browser !== "undefined" ? browser : chrome;
  const BTN_ID = "holen-yt-download-btn";

  function buildButton() {
    const btn = document.createElement("button");
    btn.id = BTN_ID;
    btn.type = "button";
    btn.title = "Download with HOLEN (fast, on-device)";
    btn.textContent = "▼ HOLEN";
    Object.assign(btn.style, {
      display: "inline-flex",
      alignItems: "center",
      gap: "6px",
      height: "36px",
      padding: "0 14px",
      marginLeft: "8px",
      background: "#d42b20",
      color: "#fffbf0",
      border: "2px solid #1a1714",
      boxShadow: "3px 3px 0 #1a1714",
      fontFamily: "system-ui, -apple-system, sans-serif",
      fontSize: "13px",
      fontWeight: "800",
      letterSpacing: "0.06em",
      cursor: "pointer",
      flexShrink: "0",
      transition: "transform 0.1s ease, box-shadow 0.1s ease",
    });

    btn.addEventListener("mouseenter", () => {
      btn.style.transform = "translate(-1px, -1px)";
      btn.style.boxShadow = "4px 4px 0 #1a1714";
    });
    btn.addEventListener("mouseleave", () => {
      btn.style.transform = "";
      btn.style.boxShadow = "3px 3px 0 #1a1714";
    });
    btn.addEventListener("click", async () => {
      const res = await api.runtime.sendMessage({
        ns: "holen",
        type: "OPEN_IN_HOLEN",
        videoUrl: window.location.href,
        auto: true,
      });
      if (!res?.ok) {
        alert(res?.error || "Open your HOLEN website once to connect the plugin.");
      }
    });
    return btn;
  }

  function injectButton() {
    if (!/\/(watch|shorts)/.test(window.location.pathname)) return;
    if (document.getElementById(BTN_ID)) return;

    const target =
      document.querySelector("ytd-watch-metadata #actions #top-level-buttons-computed") ||
      document.querySelector("#actions-inner #top-level-buttons-computed") ||
      document.querySelector("ytd-reel-video-renderer[is-active] #actions");

    if (target) {
      target.appendChild(buildButton());
    }
  }

  const observer = new MutationObserver(() => injectButton());
  observer.observe(document.documentElement, { childList: true, subtree: true });
  window.addEventListener("yt-navigate-finish", () => setTimeout(injectButton, 300));
  setTimeout(injectButton, 800);
})();

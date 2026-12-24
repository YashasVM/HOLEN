const api = typeof browser !== "undefined" ? browser : chrome;

async function init() {
  const badge = document.getElementById("status-badge");
  const ytSection = document.getElementById("yt-section");
  const idleSection = document.getElementById("idle-section");
  const ytTitle = document.getElementById("yt-title");
  const originInput = document.getElementById("origin-input");

  const stored = await api.storage.local.get("holenOrigin");
  let origin = stored.holenOrigin || "";
  originInput.value = origin;

  function refreshBadge() {
    if (origin) {
      badge.textContent = "Connected";
      badge.classList.remove("warn");
    } else {
      badge.textContent = "Not linked";
      badge.classList.add("warn");
    }
  }
  refreshBadge();

  const [tab] = await api.tabs.query({ active: true, currentWindow: true });
  const tabUrl = tab?.url || "";
  const isYouTube = /^https:\/\/(www\.|m\.)?youtube\.com\/(watch|shorts|playlist)/.test(tabUrl);

  if (isYouTube) {
    ytSection.style.display = "block";
    idleSection.style.display = "none";
    ytTitle.textContent = (tab.title || tabUrl).replace(/\s*-\s*YouTube\s*$/i, "");
  }

  async function launch(format, autoDownload) {
    const targetOrigin = originInput.value.trim() || origin;
    if (!targetOrigin) {
      originInput.focus();
      return;
    }
    const u = new URL(targetOrigin);
    if (isYouTube) u.searchParams.set("url", tabUrl);
    if (format) u.searchParams.set("format", format);
    if (autoDownload) u.searchParams.set("auto", "1");
    await api.tabs.create({ url: u.toString() });
    window.close();
  }

  document.querySelectorAll("button[data-format]").forEach((btn) => {
    btn.addEventListener("click", () => launch(btn.dataset.format, true));
  });

  document.getElementById("open-inspect").addEventListener("click", () => launch("", false));
  document.getElementById("open-app").addEventListener("click", () => launch("", false));

  document.getElementById("save-origin").addEventListener("click", async () => {
    const val = originInput.value.trim().replace(/\/+$/, "");
    if (!val) return;
    try {
      const parsed = new URL(val);
      origin = parsed.origin;
      originInput.value = origin;
      await api.storage.local.set({ holenOrigin: origin });
      refreshBadge();
    } catch {
      originInput.style.borderColor = "#d42b20";
    }
  });
}

init();

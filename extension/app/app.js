"use strict";

const store = createStore(window.localStorage);

const els = {
  playerFrame: document.getElementById("player"),
  form: document.getElementById("load-form"),
  urlInput: document.getElementById("url-input"),
  error: document.getElementById("error"),
  groups: document.getElementById("video-groups"),
  emptyHint: document.getElementById("empty-hint"),
  markBtn: document.getElementById("mark-btn"),
  offsetInput: document.getElementById("offset-input"),
  translateSelect: document.getElementById("translate-select"),
  translationToggle: document.getElementById("translation-toggle"),
  exportBtn: document.getElementById("export-btn"),
  importBtn: document.getElementById("import-btn"),
  importFile: document.getElementById("import-file"),
  downloadTranscriptBtn: document.getElementById("download-transcript-btn"),
};

let currentVideoId = store.state.lastVideoId;
const transcripts = {}; // videoId -> snippets, fetched via the extension
const translations = {}; // videoId -> translated snippets (per settings.translateTo)

// The most recently marked timestamp, highlighted in the sidebar so it's easy
// to spot after pressing SPACE. Not persisted — just a "you are here" cue.
let latestMark = null; // { videoId, seconds }

// True when running as the extension's own app page (chrome-extension://…),
// where the background worker is reachable directly.
const IS_EXTENSION_PAGE =
  typeof chrome !== "undefined" &&
  !!(chrome.runtime && chrome.runtime.id) &&
  window.location.protocol === "chrome-extension:";

const player = createPlayerController(els.playerFrame, {
  onStateChange: () => {
    // After clicking inside the YouTube iframe, keyboard focus belongs to
    // YouTube and SPACE toggles play/pause there. Pull focus back so our
    // SPACE listener works again.
    if (document.activeElement instanceof HTMLIFrameElement) {
      document.activeElement.blur();
      window.focus();
    }
  },
  onError: (code) => {
    showError(`This video can't be played here (removed, private, or embedding disabled — error ${code}).`);
  },
});

els.offsetInput.value = store.state.settings.rewindSeconds;
els.translateSelect.value = store.state.settings.translateTo;

// Translated lines are shown/hidden via a container class so toggling never
// needs a re-render; the button label and control availability follow suit.
function applyTranslationVisibility() {
  const on = store.state.settings.showTranslation;
  els.groups.classList.toggle("hide-translation", !on);
  els.translationToggle.textContent = on ? "Hide translation" : "Show translation";
  els.translationToggle.disabled = !store.state.settings.translateTo;
}
applyTranslationVisibility();

function showError(msg) {
  els.error.textContent = msg;
  els.error.hidden = !msg;
}

const watchUrl = (videoId) => `https://www.youtube.com/watch?v=${videoId}`;

// Reflect the loaded video's URL in the input box (e.g. when playing from the
// sidebar), so it can be seen and copied.
function showVideoUrl(videoId) {
  els.urlInput.value = watchUrl(videoId);
}

function jumpTo(videoId, t) {
  const target = Math.max(0, t - store.state.settings.rewindSeconds);
  if (videoId === currentVideoId) {
    if (!player.hasVideo) return;
    player.seekTo(target);
    player.play();
    latestMark = { videoId, seconds: t };
    renderList();
  } else {
    currentVideoId = videoId;
    store.setLastVideo(videoId);
    showError("");
    showVideoUrl(videoId);
    fetchTranscript(videoId, { translate: true });
    player.load(videoId, target);
    latestMark = { videoId, seconds: t };
    renderList();
  }
}

function renderTimestamps(videoId, video) {
  const ul = document.createElement("ul");
  ul.className = "timestamps";
  for (const t of video.timestamps) {
    const li = document.createElement("li");
    const isLatest = !!latestMark && latestMark.videoId === videoId && latestMark.seconds === t;
    if (isLatest) li.className = "latest";
    const jump = document.createElement("button");
    jump.className = "jump";
    const time = document.createElement("span");
    time.className = "time";
    time.textContent = formatTime(t);
    jump.appendChild(time);
    // Show everything spoken in the replay window: (mark − rewind offset) → mark.
    const from = Math.max(0, t - store.state.settings.rewindSeconds);
    const matched = findSnippetsInRange(snippetsFor(videoId), from, t);
    if (matched.length > 0) {
      const joined = matched.map((s) => s.text).join(" ").replace(/\s+/g, " ");
      const texts = document.createElement("span");
      texts.className = "texts";
      const text = document.createElement("span");
      text.className = "snippet";
      text.textContent = joined;
      texts.appendChild(text);
      const matchedT = findSnippetsInRange(translations[videoId], from, t);
      if (matchedT.length > 0) {
        const tjoined = matchedT.map((s) => s.text).join(" ").replace(/\s+/g, " ");
        const translation = document.createElement("span");
        translation.className = "translation";
        translation.textContent = tjoined;
        texts.appendChild(translation);
      }
      jump.appendChild(texts);
      jump.title = joined;
    }
    jump.addEventListener("click", () => {
      // A click that ends a text selection shouldn't seek.
      if (window.getSelection().toString()) return;
      jumpTo(videoId, t);
    });
    const del = document.createElement("button");
    del.className = "delete";
    del.textContent = "×";
    del.title = "Delete this timestamp";
    del.addEventListener("click", () => {
      store.deleteTimestamp(videoId, t);
      if (isLatest) latestMark = null;
      renderList();
    });
    li.append(jump, del);
    ul.appendChild(li);
  }
  return ul;
}

function renderList() {
  els.groups.innerHTML = "";
  const videos = Object.entries(store.state.videos).sort((a, b) =>
    (b[1].updatedAt || "").localeCompare(a[1].updatedAt || "")
  );
  els.emptyHint.hidden = videos.length > 0;
  for (const [videoId, video] of videos) {
    const section = document.createElement("section");
    section.className = "video-group" + (videoId === currentVideoId ? " current" : "");
    const header = document.createElement("div");
    header.className = "group-header";
    const fold = document.createElement("button");
    fold.className = "fold";
    fold.textContent = video.folded ? "▸" : "▾";
    fold.title = "Fold/unfold list";
    fold.addEventListener("click", () => {
      store.setFolded(videoId, !video.folded);
      renderList();
    });
    const title = document.createElement("button");
    title.className = "group-title";
    title.textContent = video.title;
    title.title = video.title;
    title.addEventListener("click", () => {
      if (window.getSelection().toString()) return;
      if (videoId !== currentVideoId) loadVideo(videoId);
    });
    const delVideo = document.createElement("button");
    delVideo.className = "delete";
    delVideo.textContent = "×";
    delVideo.title = "Remove this video and its timestamps";
    delVideo.addEventListener("click", () => {
      store.deleteVideo(videoId);
      renderList();
    });
    header.append(fold, title, delVideo);
    section.appendChild(header);
    if (!video.folded) section.appendChild(renderTimestamps(videoId, video));
    els.groups.appendChild(section);
  }
  updateDownloadButton();
  const latestEl = els.groups.querySelector("li.latest");
  if (latestEl) latestEl.scrollIntoView({ block: "nearest" });
}

function fetchTitle(videoId) {
  fetch(`https://www.youtube.com/oembed?url=${encodeURIComponent(watchUrl(videoId))}&format=json`)
    .then((r) => (r.ok ? r.json() : null))
    .then((data) => {
      if (data && data.title) {
        store.setTitle(videoId, data.title);
        renderList();
      }
    })
    .catch(() => {});
}

// Pasted transcripts (persisted with the video) win over server-fetched ones.
function snippetsFor(videoId) {
  const video = store.getVideo(videoId);
  return (video && video.transcript) || transcripts[videoId] || null;
}

// Transcripts come from the extension's background worker, which can fetch
// YouTube captions without CORS restrictions. On the extension app page it is
// messaged directly; on the website the content script relays a postMessage.
// Fails silently (extension missing/no captions) — pasted transcripts
// (Transcript button) are the fallback.
function receiveSnippets(videoId, snippets, translated) {
  let changed = false;
  if (Array.isArray(snippets) && snippets.length > 0 && !snippetsFor(videoId)) {
    transcripts[videoId] = snippets;
    changed = true;
  }
  if (Array.isArray(translated) && translated.length > 0 && !translations[videoId]) {
    translations[videoId] = translated;
    changed = true;
  }
  if (changed) renderList();
}

// `translate` requests the translated track too. YouTube rate-limits heavily,
// so this only ever runs for the currently-watched video — other sidebar
// entries simply show no snippet preview until they become current.
function fetchTranscript(videoId, { translate = false } = {}) {
  const tlang = translate ? store.state.settings.translateTo : "";
  const wantTranslation = !!tlang && !translations[videoId];
  if (snippetsFor(videoId) && !wantTranslation) return;
  if (IS_EXTENSION_PAGE) {
    chrome.runtime.sendMessage({ videoId, tlang }, (response) => {
      void chrome.runtime.lastError;
      receiveSnippets(videoId, response && response.snippets, response && response.translated);
    });
    return;
  }
  const onMessage = (event) => {
    const msg = event.data;
    if (event.source !== window || !msg) return;
    if (msg.type !== "earmark-transcript-response" || msg.videoId !== videoId) return;
    window.removeEventListener("message", onMessage);
    clearTimeout(timer);
    receiveSnippets(videoId, msg.snippets, msg.translated);
  };
  // Generous timeout: the worker may retry rate-limited transcript fetches.
  const timer = setTimeout(() => window.removeEventListener("message", onMessage), 20000);
  window.addEventListener("message", onMessage);
  window.postMessage({ type: "earmark-transcript-request", videoId, tlang }, window.location.origin);
}

function loadVideo(videoId) {
  currentVideoId = videoId;
  store.setLastVideo(videoId);
  showError("");
  showVideoUrl(videoId);
  player.cue(videoId);
  fetchTitle(videoId);
  fetchTranscript(videoId, { translate: true });
  renderList();
}

function mark() {
  if (!player.hasVideo || !currentVideoId) return;
  const seconds = player.currentTime;
  if (store.addTimestamp(currentVideoId, seconds)) {
    latestMark = { videoId: currentVideoId, seconds };
    renderList();
  }
}

els.form.addEventListener("submit", (e) => {
  e.preventDefault();
  const videoId = parseYouTubeUrl(els.urlInput.value);
  if (!videoId) {
    showError("That doesn't look like a YouTube video URL.");
    return;
  }
  loadVideo(videoId);
  els.urlInput.blur();
});

document.addEventListener("keydown", (e) => {
  if (e.code !== "Space") return;
  const t = e.target;
  if (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable) return;
  e.preventDefault();
  mark();
});

els.markBtn.addEventListener("click", () => {
  mark();
  els.markBtn.blur();
});

els.offsetInput.addEventListener("change", () => {
  const n = Math.max(0, Number(els.offsetInput.value) || 0);
  els.offsetInput.value = n;
  store.setRewindSeconds(n);
  els.offsetInput.blur();
  renderList(); // displayed subtitle ranges depend on the offset
});

els.translateSelect.addEventListener("change", () => {
  store.setTranslateTo(els.translateSelect.value);
  for (const videoId of Object.keys(translations)) delete translations[videoId];
  applyTranslationVisibility();
  renderList();
  ensureTranslations();
});

// Fetch the current video's translation if a target language is set.
// fetchTranscript no-ops when the translation is already loaded.
function ensureTranslations() {
  if (store.state.settings.translateTo && currentVideoId) {
    fetchTranscript(currentVideoId, { translate: true });
  }
}

els.translationToggle.addEventListener("click", () => {
  store.setShowTranslation(!store.state.settings.showTranslation);
  applyTranslationVisibility();
  if (store.state.settings.showTranslation) ensureTranslations();
});

const today = () => new Date().toISOString().slice(0, 10);

function downloadFile(name, text, mime) {
  const blob = new Blob([text], { type: mime });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 0);
}

els.exportBtn.addEventListener("click", () => {
  const payload = {
    app: "earmark",
    version: 2,
    exportedAt: new Date().toISOString(),
    groups: store.state.groups,
    videos: store.state.videos,
  };
  downloadFile(`earmark-${today()}.json`, JSON.stringify(payload, null, 2), "application/json");
});

// The transcript download only covers the current video — captions are only
// fetched for it (YouTube rate limits).
function updateDownloadButton() {
  els.downloadTranscriptBtn.disabled = !currentVideoId || !snippetsFor(currentVideoId);
}

els.downloadTranscriptBtn.addEventListener("click", () => {
  const videoId = currentVideoId;
  const snippets = videoId && snippetsFor(videoId);
  if (!snippets) return;
  const video = store.getVideo(videoId);
  const title = (video && video.title) || videoId;
  const { showTranslation, translateTo, rewindSeconds } = store.state.settings;
  const text = formatTranscriptText({
    title,
    videoId,
    snippets,
    translated: showTranslation && translateTo ? translations[videoId] : null,
    marks: video ? video.timestamps : [],
    rewindSeconds,
    date: today(),
  });
  downloadFile(transcriptFilename(title, videoId), text, "text/plain;charset=utf-8");
  els.downloadTranscriptBtn.blur();
});

function importData(text) {
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    showError("Import failed: that file isn't valid JSON.");
    return;
  }
  if (!data || typeof data !== "object" || !data.videos || typeof data.videos !== "object") {
    showError("Import failed: not an EarMark export file.");
    return;
  }
  store.mergeGroups(data.groups); // before videos, so they can join these groups
  store.mergeVideos(data.videos);
  showError("");
  renderList();
}

els.importBtn.addEventListener("click", () => els.importFile.click());
els.importFile.addEventListener("change", () => {
  const file = els.importFile.files[0];
  if (!file) return;
  file.text().then(importData);
  els.importFile.value = "";
});

// Opened from the toolbar/context menu on a YouTube page: ?v=<id> loads that
// video. Strip the query afterward so a refresh falls back to normal behavior.
const requestedVideo = new URLSearchParams(location.search).get("v");
if (requestedVideo && /^[A-Za-z0-9_-]{11}$/.test(requestedVideo)) {
  history.replaceState(null, "", location.pathname);
  loadVideo(requestedVideo);
} else if (currentVideoId) {
  showVideoUrl(currentVideoId);
  player.cue(currentVideoId);
  fetchTranscript(currentVideoId, { translate: true });
}
renderList();

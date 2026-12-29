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
  newGroupBtn: document.getElementById("new-group-btn"),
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

// Sidebar UI state that lives only for this page view.
// `draft` keeps typed text across re-renders (e.g. a title fetch landing mid-typing).
let nameEdit = null; // { kind: "new", moveVideoId?, draft? } | { kind: "rename", groupId, draft? }
let menuFor = null; // videoId whose "Move to group" menu is open
let rendering = false; // true while renderList rebuilds the sidebar
let confirmDeleteFor = null; // groupId whose "delete group and its videos?" prompt is showing

function el(tag, className, text) {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text !== undefined) e.textContent = text;
  return e;
}

// Inline text input for naming a group. Enter or blur commits a non-blank
// name; Escape or a blank name cancels. Either way `nameEdit` is cleared.
function nameEditor(initial, onCommit) {
  const input = el("input", "folder-name-input");
  input.type = "text";
  input.placeholder = "Group name";
  input.value = nameEdit && typeof nameEdit.draft === "string" ? nameEdit.draft : initial;
  const edit = nameEdit;
  let done = false;
  const finish = (commit) => {
    if (done) return;
    done = true;
    nameEdit = null;
    const name = input.value.trim();
    if (commit && name) onCommit(name);
    renderList();
  };
  input.addEventListener("keydown", (e) => {
    if (e.isComposing || e.keyCode === 229) return; // IME is still composing
    if (e.key === "Enter") finish(true);
    else if (e.key === "Escape") finish(false);
  });
  // Keep the typed text and caret, so a re-render can restore them.
  const remember = () => {
    if (!edit) return;
    edit.draft = input.value;
    edit.sel = [input.selectionStart, input.selectionEnd];
  };
  for (const type of ["input", "select", "keyup", "mouseup"]) input.addEventListener(type, remember);
  // Clicking elsewhere commits. Ignore blurs caused by a re-render (removing or
  // refocusing the input) or by the whole window losing focus.
  input.addEventListener("blur", () => {
    if (rendering || !input.isConnected || !document.hasFocus()) return;
    finish(true);
  });
  return input;
}

function renderMoveMenu(videoId) {
  const menu = el("div", "move-menu");
  const current = store.groupOf(videoId);
  const option = (label, selected, onPick) => {
    const b = el("button", "move-option" + (selected ? " selected" : ""), (selected ? "✓ " : "") + label);
    b.type = "button";
    b.addEventListener("click", (e) => {
      e.stopPropagation();
      menuFor = null;
      onPick();
      renderList();
    });
    menu.appendChild(b);
  };
  for (const [gid, group] of sortedGroups()) {
    option(group.name, gid === current, () => store.moveVideo(videoId, gid));
  }
  option("No group", current === null, () => store.moveVideo(videoId, null));
  option("+ New group…", false, () => {
    nameEdit = { kind: "new", moveVideoId: videoId };
  });
  return menu;
}

function renderVideo(videoId, video) {
  const section = el("section", "video-group" + (videoId === currentVideoId ? " current" : ""));
  const header = el("div", "group-header");
  const fold = el("button", "fold", video.folded ? "▸" : "▾");
  fold.title = "Fold/unfold list";
  fold.addEventListener("click", () => {
    store.setFolded(videoId, !video.folded);
    renderList();
  });
  const title = el("button", "group-title", video.title);
  title.title = video.title;
  title.addEventListener("click", () => {
    if (window.getSelection().toString()) return;
    if (videoId !== currentVideoId) loadVideo(videoId);
  });
  const move = el("button", "move", "📁");
  move.title = "Move to group";
  move.addEventListener("click", (e) => {
    e.stopPropagation();
    menuFor = menuFor === videoId ? null : videoId;
    renderList();
  });
  const delVideo = el("button", "delete", "×");
  delVideo.title = "Remove this video and its timestamps";
  delVideo.addEventListener("click", () => {
    store.deleteVideo(videoId);
    renderList();
  });
  header.append(fold, title, move, delVideo);
  if (menuFor === videoId) header.appendChild(renderMoveMenu(videoId));
  section.appendChild(header);
  if (!video.folded) section.appendChild(renderTimestamps(videoId, video));
  return section;
}

function renderDeleteConfirm(groupId, group, count) {
  const box = el("div", "folder-confirm");
  const msg = el("span", "folder-confirm-text",
    count === 1
      ? `Delete "${group.name}" and its video with all its marks? This can't be undone.`
      : `Delete "${group.name}" and its ${count} videos with all their marks? This can't be undone.`);
  const yes = el("button", "folder-confirm-delete", "Delete");
  yes.type = "button";
  yes.addEventListener("click", () => {
    confirmDeleteFor = null;
    store.deleteGroup(groupId);
    renderList();
  });
  const no = el("button", "folder-confirm-cancel", "Cancel");
  no.type = "button";
  no.addEventListener("click", () => {
    confirmDeleteFor = null;
    renderList();
  });
  box.append(msg, yes, no);
  return box;
}

function renderFolder(groupId, group, videos) {
  const section = el("section", `folder c${group.color}`);
  const header = el("div", "folder-header");
  const fold = el("button", "fold", group.folded ? "▸" : "▾");
  fold.title = "Fold/unfold group";
  fold.addEventListener("click", () => {
    store.setGroupFolded(groupId, !group.folded);
    renderList();
  });
  header.appendChild(fold);
  if (nameEdit && nameEdit.kind === "rename" && nameEdit.groupId === groupId) {
    header.appendChild(nameEditor(group.name, (name) => store.renameGroup(groupId, name)));
  } else {
    const name = el("span", "folder-name", group.name);
    name.title = group.name;
    const count = el("span", "folder-count", `(${videos.length})`);
    const rename = el("button", "folder-rename", "✎");
    rename.title = "Rename group";
    rename.addEventListener("click", () => {
      nameEdit = { kind: "rename", groupId };
      renderList();
    });
    const del = el("button", "delete", "×");
    del.title = "Delete this group and its videos";
    del.addEventListener("click", () => {
      // Videos are deleted with the group, so ask first unless it's empty.
      if (videos.length === 0) store.deleteGroup(groupId);
      else confirmDeleteFor = groupId;
      renderList();
    });
    header.append(name, count, rename, del);
  }
  section.appendChild(header);
  if (confirmDeleteFor === groupId) section.appendChild(renderDeleteConfirm(groupId, group, videos.length));
  if (!group.folded) {
    const body = el("div", "folder-body");
    if (videos.length === 0) body.appendChild(el("p", "folder-empty", "Empty — use 📁 on a video to move it here."));
    for (const [videoId, video] of videos) body.appendChild(renderVideo(videoId, video));
    section.appendChild(body);
  }
  return section;
}

const sortedGroups = () =>
  Object.entries(store.state.groups).sort((a, b) => a[1].name.localeCompare(b[1].name));

function renderList() {
  rendering = true;
  try {
    renderSidebar();
  } finally {
    rendering = false;
  }
}

function renderSidebar() {
  els.groups.innerHTML = "";
  const videos = Object.entries(store.state.videos).sort((a, b) =>
    (b[1].updatedAt || "").localeCompare(a[1].updatedAt || "")
  );
  els.emptyHint.hidden = videos.length > 0;
  let focusInput = null;
  if (nameEdit && nameEdit.kind === "new") {
    const { moveVideoId } = nameEdit;
    focusInput = nameEditor("", (name) => {
      const gid = store.createGroup(name);
      if (gid && moveVideoId) store.moveVideo(moveVideoId, gid);
    });
    els.groups.appendChild(focusInput);
  }
  for (const [groupId, group] of sortedGroups()) {
    const inGroup = videos.filter(([videoId]) => store.groupOf(videoId) === groupId);
    els.groups.appendChild(renderFolder(groupId, group, inGroup));
  }
  for (const [videoId, video] of videos) {
    if (store.groupOf(videoId) === null) els.groups.appendChild(renderVideo(videoId, video));
  }
  updateDownloadButton();
  const editor = focusInput || els.groups.querySelector(".folder-name-input");
  if (editor) {
    editor.focus();
    // First open selects all (handy for rename); later renders restore the caret.
    const sel = nameEdit && nameEdit.sel;
    if (sel) editor.setSelectionRange(sel[0], sel[1]);
    else editor.select();
  }
  const latestEl = els.groups.querySelector("li.latest");
  if (latestEl && !editor) latestEl.scrollIntoView({ block: "nearest" });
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

els.newGroupBtn.addEventListener("click", () => {
  nameEdit = { kind: "new" };
  menuFor = null;
  renderList();
});

// Close the "Move to group" menu on any click outside it, or on Escape.
document.addEventListener("click", (e) => {
  if (menuFor && !e.target.closest(".move-menu")) {
    menuFor = null;
    renderList();
  }
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && (menuFor || confirmDeleteFor)) {
    menuFor = null;
    confirmDeleteFor = null;
    renderList();
  }
});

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

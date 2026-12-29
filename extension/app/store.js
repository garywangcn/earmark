"use strict";

const STORAGE_KEY = "listenpractice:v1";
const GROUP_COLOR_COUNT = 8; // pastel backgrounds .folder.c0 – .c7 in style.css

// storage: anything with getItem/setItem (localStorage in the browser, a fake in tests)
function createStore(storage) {
  let state;
  try {
    const raw = storage.getItem(STORAGE_KEY);
    state = raw ? JSON.parse(raw) : null;
  } catch {
    state = null;
  }
  if (!state || typeof state !== "object" || !state.settings || !state.videos) {
    state = { settings: { rewindSeconds: 3 }, lastVideoId: null, videos: {} };
  }
  if (typeof state.settings.translateTo !== "string") state.settings.translateTo = "zh-Hans";
  if (typeof state.settings.showTranslation !== "boolean") state.settings.showTranslation = false;
  if (!state.groups || typeof state.groups !== "object") state.groups = {};

  function save() {
    try {
      storage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      // Quota exceeded (large transcripts) — keep running on in-memory state.
    }
  }

  function ensureVideo(videoId) {
    if (!state.videos[videoId]) {
      state.videos[videoId] = {
        title: videoId,
        timestamps: [],
        folded: false,
        updatedAt: new Date().toISOString(),
      };
    }
    return state.videos[videoId];
  }

  const cleanName = (name) => (typeof name === "string" ? name.trim() : "");
  const hasGroup = (id) => typeof id === "string" && Object.prototype.hasOwnProperty.call(state.groups, id);
  const validColor = (c) => Number.isInteger(c) && c >= 0 && c < GROUP_COLOR_COUNT;
  // Least-used color, so groups side by side look different.
  const nextColor = () => {
    const used = new Array(GROUP_COLOR_COUNT).fill(0);
    for (const g of Object.values(state.groups)) if (validColor(g.color)) used[g.color]++;
    return used.indexOf(Math.min(...used));
  };
  // Groups saved before colors existed get one now, oldest first (saved with the next change).
  Object.values(state.groups)
    .filter((g) => g && !validColor(g.color))
    .sort((a, b) => String(a.createdAt || "").localeCompare(String(b.createdAt || "")))
    .forEach((g) => (g.color = nextColor()));
  const newGroupId = () => "g" + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

  return {
    get state() {
      return state;
    },
    getVideo(videoId) {
      return state.videos[videoId] || null;
    },
    setLastVideo(videoId) {
      state.lastVideoId = videoId;
      ensureVideo(videoId);
      save();
    },
    setTitle(videoId, title) {
      ensureVideo(videoId).title = title;
      save();
    },
    addTimestamp(videoId, seconds) {
      const video = ensureVideo(videoId);
      if (video.timestamps.some((t) => Math.abs(t - seconds) < 0.5)) return false;
      video.timestamps.push(seconds);
      video.timestamps.sort((a, b) => a - b);
      video.updatedAt = new Date().toISOString();
      save();
      return true;
    },
    deleteTimestamp(videoId, seconds) {
      const video = ensureVideo(videoId);
      video.timestamps = video.timestamps.filter((t) => t !== seconds);
      save();
    },
    // Merge an exported `videos` map into this store: new videos are added,
    // timestamps are unioned (0.5s near-duplicate guard), local titles win.
    mergeVideos(videos) {
      if (!videos || typeof videos !== "object") return;
      for (const [videoId, incoming] of Object.entries(videos)) {
        if (!/^[A-Za-z0-9_-]{11}$/.test(videoId)) continue;
        if (!incoming || !Array.isArray(incoming.timestamps)) continue;
        const isNew = !state.videos[videoId];
        const video = ensureVideo(videoId);
        if (isNew && typeof incoming.title === "string") video.title = incoming.title;
        if (isNew && typeof incoming.folded === "boolean") video.folded = incoming.folded;
        if (
          hasGroup(incoming.groupId) &&
          (isNew || !hasGroup(video.groupId))
        ) {
          video.groupId = incoming.groupId;
        }
        if (!video.transcript && Array.isArray(incoming.transcript)) {
          video.transcript = incoming.transcript;
        }
        for (const t of incoming.timestamps) {
          if (typeof t !== "number" || !Number.isFinite(t) || t < 0) continue;
          if (video.timestamps.some((e) => Math.abs(e - t) < 0.5)) continue;
          video.timestamps.push(t);
        }
        video.timestamps.sort((a, b) => a - b);
        if (typeof incoming.updatedAt === "string" && incoming.updatedAt > video.updatedAt) {
          video.updatedAt = incoming.updatedAt;
        }
      }
      save();
    },
    // Merge an exported `groups` map: new group ids are added, local names win.
    // Call before mergeVideos so incoming videos can join these groups.
    mergeGroups(groups) {
      if (!groups || typeof groups !== "object") return;
      for (const [id, incoming] of Object.entries(groups)) {
        if (!/^[A-Za-z0-9_-]{1,64}$/.test(id) || id === "__proto__") continue;
        if (hasGroup(id)) continue;
        const name = incoming && cleanName(incoming.name);
        if (!name) continue;
        state.groups[id] = {
          name,
          folded: typeof incoming.folded === "boolean" ? incoming.folded : false,
          createdAt: typeof incoming.createdAt === "string" ? incoming.createdAt : new Date().toISOString(),
        };
        state.groups[id].color = validColor(incoming.color) ? incoming.color : nextColor();
      }
      save();
    },
    deleteVideo(videoId) {
      delete state.videos[videoId];
      if (state.lastVideoId === videoId) state.lastVideoId = null;
      save();
    },
    setTranscript(videoId, snippets) {
      ensureVideo(videoId).transcript = snippets;
      save();
    },
    setFolded(videoId, folded) {
      ensureVideo(videoId).folded = folded;
      save();
    },
    createGroup(name) {
      const clean = cleanName(name);
      if (!clean) return null;
      let id = newGroupId();
      while (state.groups[id]) id = newGroupId();
      state.groups[id] = { name: clean, folded: false, color: nextColor(), createdAt: new Date().toISOString() };
      save();
      return id;
    },
    renameGroup(id, name) {
      const clean = cleanName(name);
      if (!state.groups[id] || !clean) return false;
      state.groups[id].name = clean;
      save();
      return true;
    },
    // Deletes the group together with its videos (and their timestamps).
    deleteGroup(id) {
      delete state.groups[id];
      for (const [videoId, video] of Object.entries(state.videos)) {
        if (video.groupId !== id) continue;
        delete state.videos[videoId];
        if (state.lastVideoId === videoId) state.lastVideoId = null;
      }
      save();
    },
    setGroupFolded(id, folded) {
      if (!state.groups[id]) return;
      state.groups[id].folded = folded;
      save();
    },
    moveVideo(videoId, groupId) {
      const video = ensureVideo(videoId);
      if (hasGroup(groupId)) video.groupId = groupId;
      else delete video.groupId;
      save();
    },
    // The video's group id, or null when ungrouped or its group no longer exists.
    groupOf(videoId) {
      const video = state.videos[videoId];
      const id = video && video.groupId;
      return hasGroup(id) ? id : null;
    },
    setRewindSeconds(n) {
      state.settings.rewindSeconds = n;
      save();
    },
    setTranslateTo(code) {
      state.settings.translateTo = code;
      save();
    },
    setShowTranslation(on) {
      state.settings.showTranslation = on;
      save();
    },
  };
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = { createStore, STORAGE_KEY, GROUP_COLOR_COUNT };
}

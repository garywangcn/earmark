"use strict";
const test = require("node:test");
const assert = require("node:assert");
const { createStore, STORAGE_KEY, GROUP_COLOR_COUNT } = require("../extension/app/store.js");

function fakeStorage(initial) {
  const map = new Map(initial ? [[STORAGE_KEY, initial]] : []);
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    dump: () => map.get(STORAGE_KEY),
  };
}

test("starts with defaults on empty storage", () => {
  const store = createStore(fakeStorage());
  assert.strictEqual(store.state.settings.rewindSeconds, 3);
  assert.strictEqual(store.state.lastVideoId, null);
  assert.deepStrictEqual(store.state.videos, {});
});

test("starts with defaults on corrupt JSON", () => {
  const store = createStore(fakeStorage("{not json"));
  assert.strictEqual(store.state.settings.rewindSeconds, 3);
});

test("addTimestamp keeps entries sorted and persists", () => {
  const storage = fakeStorage();
  const store = createStore(storage);
  assert.strictEqual(store.addTimestamp("vid00000001", 95), true);
  assert.strictEqual(store.addTimestamp("vid00000001", 12.4), true);
  assert.deepStrictEqual(store.getVideo("vid00000001").timestamps, [12.4, 95]);
  const persisted = JSON.parse(storage.dump());
  assert.deepStrictEqual(persisted.videos.vid00000001.timestamps, [12.4, 95]);
});

test("addTimestamp rejects near-duplicates within 0.5s", () => {
  const store = createStore(fakeStorage());
  assert.strictEqual(store.addTimestamp("vid00000001", 10.0), true);
  assert.strictEqual(store.addTimestamp("vid00000001", 10.4), false);
  assert.strictEqual(store.addTimestamp("vid00000001", 10.6), true);
  assert.deepStrictEqual(store.getVideo("vid00000001").timestamps, [10.0, 10.6]);
});

test("deleteTimestamp removes the entry", () => {
  const store = createStore(fakeStorage());
  store.addTimestamp("vid00000001", 10);
  store.addTimestamp("vid00000001", 20);
  store.deleteTimestamp("vid00000001", 10);
  assert.deepStrictEqual(store.getVideo("vid00000001").timestamps, [20]);
});

test("setLastVideo creates the record and persists", () => {
  const storage = fakeStorage();
  const store = createStore(storage);
  store.setLastVideo("vid00000001");
  assert.strictEqual(store.state.lastVideoId, "vid00000001");
  assert.ok(store.getVideo("vid00000001"));
  const reloaded = createStore(storage);
  assert.strictEqual(reloaded.state.lastVideoId, "vid00000001");
});

test("deleteVideo removes the record and persists", () => {
  const storage = fakeStorage();
  const store = createStore(storage);
  store.addTimestamp("vid00000001", 10);
  store.addTimestamp("vid00000002", 20);
  store.deleteVideo("vid00000001");
  assert.strictEqual(store.getVideo("vid00000001"), null);
  assert.ok(store.getVideo("vid00000002"));
  const reloaded = createStore(storage);
  assert.strictEqual(reloaded.getVideo("vid00000001"), null);
});

test("deleteVideo clears lastVideoId when it pointed at the deleted video", () => {
  const store = createStore(fakeStorage());
  store.setLastVideo("vid00000001");
  store.deleteVideo("vid00000001");
  assert.strictEqual(store.state.lastVideoId, null);
});

test("deleteVideo keeps lastVideoId for other videos", () => {
  const store = createStore(fakeStorage());
  store.setLastVideo("vid00000002");
  store.addTimestamp("vid00000001", 10);
  store.deleteVideo("vid00000001");
  assert.strictEqual(store.state.lastVideoId, "vid00000002");
});

test("mergeVideos adds new videos and unions timestamps without near-duplicates", () => {
  const store = createStore(fakeStorage());
  store.addTimestamp("vid00000001", 10);
  store.mergeVideos({
    vid00000001: { title: "A", timestamps: [10.2, 30], folded: false, updatedAt: "2026-01-01T00:00:00Z" },
    vid00000002: { title: "B", timestamps: [5], folded: true, updatedAt: "2026-01-02T00:00:00Z" },
  });
  assert.deepStrictEqual(store.getVideo("vid00000001").timestamps, [10, 30]);
  assert.deepStrictEqual(store.getVideo("vid00000002").timestamps, [5]);
  assert.strictEqual(store.getVideo("vid00000002").title, "B");
  assert.strictEqual(store.getVideo("vid00000002").folded, true);
});

test("mergeVideos keeps the local title and skips invalid entries", () => {
  const store = createStore(fakeStorage());
  store.setTitle("vid00000001", "Local title");
  store.mergeVideos({
    vid00000001: { title: "Remote title", timestamps: [7, "bad", -3] },
    "bad id": { title: "x", timestamps: [1] },
    vid00000003: { title: "x", timestamps: "nope" },
  });
  assert.strictEqual(store.getVideo("vid00000001").title, "Local title");
  assert.deepStrictEqual(store.getVideo("vid00000001").timestamps, [7]);
  assert.strictEqual(store.getVideo("bad id"), null);
  assert.strictEqual(store.getVideo("vid00000003"), null);
});

test("mergeVideos persists and tolerates junk input", () => {
  const storage = fakeStorage();
  const store = createStore(storage);
  store.mergeVideos(null);
  store.mergeVideos("junk");
  store.mergeVideos({ vid00000009: { timestamps: [1.5] } });
  const reloaded = createStore(storage);
  assert.deepStrictEqual(reloaded.getVideo("vid00000009").timestamps, [1.5]);
});

test("mergeVideos copies a transcript when the local video has none", () => {
  const store = createStore(fakeStorage());
  store.addTimestamp("vid00000001", 10);
  store.mergeVideos({
    vid00000001: { timestamps: [], transcript: [{ start: 1, text: "a" }] },
    vid00000002: { timestamps: [5], transcript: [{ start: 2, text: "b" }] },
  });
  assert.deepStrictEqual(store.getVideo("vid00000001").transcript, [{ start: 1, text: "a" }]);
  assert.deepStrictEqual(store.getVideo("vid00000002").transcript, [{ start: 2, text: "b" }]);
});

test("mergeVideos keeps the local transcript over the incoming one", () => {
  const store = createStore(fakeStorage());
  store.setTranscript("vid00000001", [{ start: 1, text: "local" }]);
  store.mergeVideos({
    vid00000001: { timestamps: [], transcript: [{ start: 1, text: "remote" }] },
  });
  assert.deepStrictEqual(store.getVideo("vid00000001").transcript, [{ start: 1, text: "local" }]);
});

test("translateTo defaults to zh-Hans, also for pre-existing stored settings", () => {
  assert.strictEqual(createStore(fakeStorage()).state.settings.translateTo, "zh-Hans");
  const legacy = JSON.stringify({ settings: { rewindSeconds: 4 }, lastVideoId: null, videos: {} });
  const store = createStore(fakeStorage(legacy));
  assert.strictEqual(store.state.settings.translateTo, "zh-Hans");
  assert.strictEqual(store.state.settings.rewindSeconds, 4);
});

test("setTranslateTo persists, including the empty (off) value", () => {
  const storage = fakeStorage();
  const store = createStore(storage);
  store.setTranslateTo("");
  assert.strictEqual(createStore(storage).state.settings.translateTo, "");
  store.setTranslateTo("ja");
  assert.strictEqual(createStore(storage).state.settings.translateTo, "ja");
});

test("showTranslation defaults to false and persists", () => {
  assert.strictEqual(createStore(fakeStorage()).state.settings.showTranslation, false);
  const legacy = JSON.stringify({ settings: { rewindSeconds: 3 }, lastVideoId: null, videos: {} });
  assert.strictEqual(createStore(fakeStorage(legacy)).state.settings.showTranslation, false);
  const storage = fakeStorage();
  createStore(storage).setShowTranslation(true);
  assert.strictEqual(createStore(storage).state.settings.showTranslation, true);
});

test("setTitle, setFolded, setRewindSeconds persist", () => {
  const storage = fakeStorage();
  const store = createStore(storage);
  store.setTitle("vid00000001", "My video");
  store.setFolded("vid00000001", true);
  store.setRewindSeconds(5);
  const reloaded = createStore(storage);
  assert.strictEqual(reloaded.getVideo("vid00000001").title, "My video");
  assert.strictEqual(reloaded.getVideo("vid00000001").folded, true);
  assert.strictEqual(reloaded.state.settings.rewindSeconds, 5);
});

test("groups default to {} also for pre-existing stored state", () => {
  const old = JSON.stringify({ settings: { rewindSeconds: 3 }, lastVideoId: null, videos: {} });
  const store = createStore(fakeStorage(old));
  assert.deepStrictEqual(store.state.groups, {});
});

test("createGroup trims, persists, rejects blank", () => {
  const storage = fakeStorage();
  const store = createStore(storage);
  const id = store.createGroup("  IELTS ");
  assert.strictEqual(typeof id, "string");
  assert.strictEqual(store.state.groups[id].name, "IELTS");
  assert.strictEqual(store.state.groups[id].folded, false);
  assert.strictEqual(JSON.parse(storage.dump()).groups[id].name, "IELTS");
  assert.strictEqual(store.createGroup("   "), null);
  assert.strictEqual(Object.keys(store.state.groups).length, 1);
});

test("moveVideo assigns and clears groupId", () => {
  const store = createStore(fakeStorage());
  store.setLastVideo("vid00000001");
  const id = store.createGroup("A");
  store.moveVideo("vid00000001", id);
  assert.strictEqual(store.groupOf("vid00000001"), id);
  store.moveVideo("vid00000001", null);
  assert.strictEqual(store.groupOf("vid00000001"), null);
  assert.strictEqual("groupId" in store.getVideo("vid00000001"), false);
  store.moveVideo("vid00000001", "nope");
  assert.strictEqual(store.groupOf("vid00000001"), null);
});

test("deleteGroup deletes the group and its videos, keeping other videos", () => {
  const storage = fakeStorage();
  const store = createStore(storage);
  const id = store.createGroup("A");
  store.setLastVideo("vid00000001");
  store.setLastVideo("vid00000002");
  store.setLastVideo("vid00000003");
  store.moveVideo("vid00000001", id);
  store.moveVideo("vid00000003", id);
  store.deleteGroup(id);
  assert.strictEqual(store.state.groups[id], undefined);
  assert.strictEqual(store.getVideo("vid00000001"), null);
  assert.strictEqual(store.getVideo("vid00000003"), null);
  assert.ok(store.getVideo("vid00000002"));
  assert.strictEqual(store.state.lastVideoId, null); // it pointed at a deleted video
  const persisted = JSON.parse(storage.dump());
  assert.deepStrictEqual(Object.keys(persisted.videos), ["vid00000002"]);
});

test("renameGroup and setGroupFolded persist", () => {
  const storage = fakeStorage();
  const store = createStore(storage);
  const id = store.createGroup("Old");
  assert.strictEqual(store.renameGroup(id, " New "), true);
  assert.strictEqual(store.state.groups[id].name, "New");
  assert.strictEqual(store.renameGroup(id, "  "), false);
  assert.strictEqual(store.state.groups[id].name, "New");
  assert.strictEqual(store.renameGroup("nope", "X"), false);
  store.setGroupFolded(id, true);
  const persisted = JSON.parse(storage.dump());
  assert.strictEqual(persisted.groups[id].name, "New");
  assert.strictEqual(persisted.groups[id].folded, true);
});

test("groupOf ignores a dangling groupId", () => {
  const raw = JSON.stringify({
    settings: { rewindSeconds: 3 },
    lastVideoId: null,
    groups: {},
    videos: { vid00000001: { title: "x", timestamps: [], groupId: "gone" } },
  });
  const store = createStore(fakeStorage(raw));
  assert.strictEqual(store.groupOf("vid00000001"), null);
});

test("mergeGroups adds new groups, keeps local names, tolerates junk", () => {
  const raw = JSON.stringify({
    settings: { rewindSeconds: 3 }, lastVideoId: null, videos: {},
    groups: { a: { name: "Local", folded: false, createdAt: "2026-01-01" } },
  });
  const store = createStore(fakeStorage(raw));
  store.mergeGroups({ a: { name: "Remote" }, b: { name: "B" }, c: { name: "  " } });
  assert.strictEqual(store.state.groups.a.name, "Local");
  assert.strictEqual(store.state.groups.b.name, "B");
  assert.strictEqual(store.state.groups.b.folded, false);
  assert.strictEqual(store.state.groups.c, undefined);
  assert.doesNotThrow(() => store.mergeGroups(null));
  assert.doesNotThrow(() => store.mergeGroups("junk"));
});

test("mergeVideos applies incoming groupId only to new or ungrouped videos", () => {
  const store = createStore(fakeStorage());
  const a = store.createGroup("A");
  store.mergeGroups({ b: { name: "B" } });
  store.setLastVideo("local000001");
  store.setLastVideo("local000002");
  store.moveVideo("local000001", a);
  store.mergeVideos({
    local000001: { timestamps: [], groupId: "b" },
    local000002: { timestamps: [], groupId: "b" },
    newvid00001: { timestamps: [], groupId: "b" },
    newvid00002: { timestamps: [], groupId: "missing" },
  });
  assert.strictEqual(store.groupOf("local000001"), a);
  assert.strictEqual(store.groupOf("local000002"), "b");
  assert.strictEqual(store.groupOf("newvid00001"), "b");
  assert.strictEqual(store.groupOf("newvid00002"), null);
  assert.strictEqual("groupId" in store.getVideo("newvid00002"), false);
});

test("mergeVideos from an old export leaves videos ungrouped", () => {
  const store = createStore(fakeStorage());
  store.mergeVideos({ newvid00001: { title: "T", timestamps: [1] } });
  assert.strictEqual(store.groupOf("newvid00001"), null);
});

test("createGroup gives each new group the least-used color", () => {
  const store = createStore(fakeStorage());
  const colors = [];
  for (let i = 0; i < GROUP_COLOR_COUNT; i++) colors.push(store.state.groups[store.createGroup("G" + i)].color);
  assert.deepStrictEqual([...colors].sort((a, b) => a - b), [...Array(GROUP_COLOR_COUNT).keys()]);
  const firstId = Object.keys(store.state.groups)[0];
  store.deleteGroup(firstId);
  assert.strictEqual(store.state.groups[store.createGroup("Again")].color, colors[0]);
});

test("mergeGroups keeps a valid incoming color and assigns one otherwise", () => {
  const store = createStore(fakeStorage());
  store.mergeGroups({ a: { name: "A", color: 3 }, b: { name: "B", color: 99 }, c: { name: "C" } });
  assert.strictEqual(store.state.groups.a.color, 3);
  const { b, c } = store.state.groups;
  for (const g of [b, c]) assert.ok(Number.isInteger(g.color) && g.color >= 0 && g.color < GROUP_COLOR_COUNT);
  assert.strictEqual(new Set([3, b.color, c.color]).size, 3);
});

test("groups saved without a color get distinct colors on load", () => {
  const raw = JSON.stringify({
    settings: { rewindSeconds: 3 }, lastVideoId: null, videos: {},
    groups: {
      a: { name: "A", createdAt: "2026-01-01" },
      b: { name: "B", createdAt: "2026-01-02", color: 0 },
      c: { name: "C", createdAt: "2026-01-03" },
    },
  });
  const store = createStore(fakeStorage(raw));
  const colors = ["a", "b", "c"].map((id) => store.state.groups[id].color);
  assert.strictEqual(colors[1], 0);
  assert.strictEqual(new Set(colors).size, 3);
  assert.strictEqual(store.state.groups[store.createGroup("D")].color === 0, false);
});

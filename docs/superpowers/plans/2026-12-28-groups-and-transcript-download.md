# Groups + Transcript Download Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let users group sidebar videos into folders (carried through Export/Import) and download the current video's transcript as a readable `.txt`.

**Architecture:** Groups live in `state.groups` with a `groupId` on each video; all mutation goes through `store.js` (unit-tested). Transcript text is produced by a pure helper in `helpers.js` (unit-tested). `app.js` renders groups/menus and wires buttons; verified manually in the browser.

**Tech Stack:** Vanilla JS Chrome extension app, `node:test` for unit tests.

**Spec:** `docs/superpowers/specs/2026-12-28-groups-and-transcript-download-design.md`

## Global Constraints
- No new dependencies; plain DOM, no `prompt()`/`alert()`/`confirm()` dialogs.
- Old localStorage state and old export files (no `groups`) must keep working.
- Downloads apply to the **current video only**.
- **+ New group** button sits at the top of the sidebar, in `#sidebar-actions`, before Export/Import.
- Existing CSS class `video-group` means *one video*; group (folder) elements use the `folder` prefix to avoid collision.
- Run all tests: `node --test tests/` from the repo root.

## Review Focus
- Deleting a group never deletes videos; they become ungrouped (store test in Task 1).
- A video whose `groupId` points at a missing group renders as ungrouped, not lost (store test `groupOf` in Task 1).
- Import of an old file (no `groups`) and import of a `groupId` referencing an unknown group both yield ungrouped videos (Task 2).
- Blank/whitespace group names are rejected; names are trimmed (Task 1).
- Titles with `/ \ : * ? " < > |` produce a safe filename (Task 3 test).

---

### Task 1: Group storage in the store

**Files:**
- Modify: `extension/app/store.js`
- Test: `tests/store.test.js`

**Interfaces:**
- Produces on the store object:
  - `createGroup(name: string) → string|null` — trims; returns new id (`"g" + Date.now().toString(36) + random`), `null` for blank names. Group shape `{ name, folded: false, createdAt: ISO }`.
  - `renameGroup(id, name) → boolean` — false for unknown id or blank name.
  - `deleteGroup(id)` — removes group, deletes `groupId` from its videos.
  - `setGroupFolded(id, folded: boolean)`
  - `moveVideo(videoId, groupId: string|null)` — `null` or unknown group ⇒ removes `groupId`. Does not change `updatedAt`.
  - `groupOf(videoId) → string|null` — the video's `groupId` only if that group exists.
  - `state.groups` always an object (initialised `{}` when missing, like settings defaults).

- [ ] **Step 1: Write failing tests** in `tests/store.test.js`:
  - `"groups default to {} also for pre-existing stored state"` — old state JSON without `groups` ⇒ `deepStrictEqual(store.state.groups, {})`.
  - `"createGroup trims, persists, rejects blank"` — `createGroup("  IELTS ")` returns a string id; `state.groups[id].name === "IELTS"`, `folded === false`; persisted dump contains it; `createGroup("   ") === null`.
  - `"moveVideo assigns and clears groupId"` — create video via `setLastVideo`, `moveVideo(v, id)` ⇒ `groupOf(v) === id`; `moveVideo(v, null)` ⇒ `groupOf(v) === null` and `"groupId" in getVideo(v)` is false; `moveVideo(v, "nope")` ⇒ `groupOf(v) === null`.
  - `"deleteGroup ungroups its videos without deleting them"` — two videos in group, `deleteGroup(id)` ⇒ group gone, both videos still exist, `groupOf` null.
  - `"renameGroup and setGroupFolded persist"` — rename to `" New "` ⇒ `"New"`, returns true; blank ⇒ false and name unchanged; unknown id ⇒ false; folded persists in dump.
  - `"groupOf ignores a dangling groupId"` — stored state with `videos.x.groupId = "gone"` ⇒ `groupOf("x") === null`.

- [ ] **Step 2: Run** `node --test tests/store.test.js` — Expected: new tests FAIL (`createGroup is not a function` etc.).
- [ ] **Step 3: Implement** the Interfaces above in `store.js`.
- [ ] **Step 4: Run** `node --test tests/` — Expected: all PASS.
- [ ] **Step 5: Commit** `git commit -m "feat(store): add groups and moving videos between them"`

### Task 2: Groups in Export/Import merge

**Files:**
- Modify: `extension/app/store.js` (`mergeVideos` → add `mergeGroups`), `extension/app/app.js` (export payload + `importData`)
- Test: `tests/store.test.js`

**Interfaces:**
- Consumes: Task 1 `state.groups`, `groupOf`.
- Produces: `mergeGroups(groups)` — adds incoming groups whose id is absent locally (valid when `name` is a non-blank string; folded defaults false); existing ids keep local name. Tolerates junk (non-object ⇒ no-op).
- `mergeVideos` change: copy incoming `groupId` (string) onto the video when the video is new locally **or** has no `groupOf`, and only if `state.groups[groupId]` exists at that point. Import must therefore call `mergeGroups` **before** `mergeVideos`.
- Export payload: `{ app: "earmark", version: 2, exportedAt, groups: store.state.groups, videos }`.

- [ ] **Step 1: Write failing tests:**
  - `"mergeGroups adds new groups, keeps local names, tolerates junk"` — local `{a: "Local"}`; merge `{a:{name:"Remote"}, b:{name:"B"}, c:{name:"  "}}` ⇒ a is `"Local"`, b added, c skipped; `mergeGroups(null)` doesn't throw.
  - `"mergeVideos applies incoming groupId only to new or ungrouped videos"` — local video L1 in group a, L2 ungrouped; incoming L1→b, L2→b, N1 (new)→b, N2 (new)→"missing" ⇒ L1 stays a, L2 → b, N1 → b, N2 ungrouped.
  - `"mergeVideos from an old export leaves videos ungrouped"` — incoming without groupId ⇒ `groupOf` null.
- [ ] **Step 2: Run** `node --test tests/store.test.js` — Expected: FAIL.
- [ ] **Step 3: Implement** `mergeGroups`, the `mergeVideos` change, export `version: 2` + `groups`, and in `importData` call `store.mergeGroups(data.groups)` before `store.mergeVideos(data.videos)`.
- [ ] **Step 4: Run** `node --test tests/` — Expected: all PASS.
- [ ] **Step 5: Commit** `git commit -m "feat: export and import groups"`

### Task 3: Transcript text helper

**Files:**
- Modify: `extension/app/helpers.js`
- Test: `tests/helpers.test.js`

**Interfaces:**
- Produces (both exported via `module.exports`):
  - `formatTranscriptText({ title, videoId, snippets, translated, marks, rewindSeconds, date }) → string`
    - Header lines: `title`, `https://www.youtube.com/watch?v=<videoId>`, `Exported from EarMark on <date>` (date string passed in, `YYYY-MM-DD`), blank line.
    - One line per snippet: prefix `"★ "` if starred else `"  "`, then `formatTime(start)`, two spaces, text with whitespace collapsed/trimmed.
    - Starred: snippet is in `findSnippetsInRange(snippets, max(0, m − rewindSeconds), m)` for any `m` in `marks`.
    - If `translated` is a non-empty array: after each line, a line of spaces aligned under the text column plus `findSnippet(translated, start).text` (collapsed), only when found and its text differs from empty.
    - Lines joined with `"\n"`, file ends with `"\n"`.
  - `transcriptFilename(title, videoId) → string` — replace `[\\/:*?"<>|\n\r\t]` with space, collapse spaces, trim, cut to 100 chars; empty ⇒ `videoId`; append `.txt`.

- [ ] **Step 1: Write failing tests:**
  - `"formatTranscriptText writes header and one line per snippet"` — snippets `[{start:0,text:"Hello  world"},{start:65,text:"Bye"}]`, marks `[]`, date `"2026-12-28"` ⇒ exactly `"T\nhttps://www.youtube.com/watch?v=abcdefghijk\nExported from EarMark on 2026-12-28\n\n  0:00  Hello world\n  1:05  Bye\n"`.
  - `"formatTranscriptText stars lines in a mark's replay window"` — snippets at 0, 10, 20; marks `[12]`, rewind 3 ⇒ line `1` (`0:10`) starts with `"★ "`, others with `"  "`.
  - `"formatTranscriptText adds aligned translation lines"` — translated `[{start:0,text:"你好"}]` ⇒ line after `  0:00  Hello world` is `"        你好"` (spaces to the width of `"  0:00  "`).
  - `"transcriptFilename sanitises and falls back to the id"` — `transcriptFilename('Ep 1: "Why?"', "abcdefghijk") === "Ep 1 Why.txt"`; `transcriptFilename("  ", "abcdefghijk") === "abcdefghijk.txt"`.
- [ ] **Step 2: Run** `node --test tests/helpers.test.js` — Expected: FAIL.
- [ ] **Step 3: Implement** both functions.
- [ ] **Step 4: Run** `node --test tests/` — Expected: all PASS.
- [ ] **Step 5: Commit** `git commit -m "feat(helpers): format transcripts as readable text"`

### Task 4: Transcript download button

**Files:**
- Modify: `extension/app/index.html` (controls row), `extension/app/app.js`

**Interfaces:**
- Consumes: Task 3 `formatTranscriptText`, `transcriptFilename`; existing `snippetsFor`, `translations`, `store.state.settings`.

- [ ] **Step 1:** Add `<button id="download-transcript-btn" type="button" title="Download the current video's transcript as a text file">⬇ Transcript</button>` after `#translation-toggle`.
- [ ] **Step 2:** In `app.js`: `updateDownloadButton()` sets `disabled = !snippetsFor(currentVideoId)`; call it at the end of `renderList()`. Click handler builds text with `translated` = `translations[currentVideoId]` only when `settings.showTranslation && settings.translateTo`, `marks` = current video's timestamps, `date` = today ISO slice; downloads via Blob + `<a download>` (same pattern as Export). Factor that pattern into `downloadFile(name, text, mime)` and use it for Export too.
- [ ] **Step 3: Verify manually** (`python3 server.py` or load unpacked extension): button disabled before captions arrive; enabled after; file named after title, contains ★ on marked lines; translation lines appear only when shown.
- [ ] **Step 4: Run** `node --test tests/` — Expected: all PASS.
- [ ] **Step 5: Commit** `git commit -m "feat: download the current video's transcript as text"`

### Task 5: Groups in the sidebar UI

**Files:**
- Modify: `extension/app/index.html`, `extension/app/app.js`, `extension/app/style.css`, `README.md` (Use section: groups + transcript download)

**Interfaces:**
- Consumes: Task 1 store methods.

- [ ] **Step 1: HTML** — in `#sidebar-actions`, first child `<button id="new-group-btn" type="button">+ New group</button>`.
- [ ] **Step 2: Inline name editor** — `nameEditor(initial, onCommit)` returns an `<input class="folder-name-input">`; Enter commits trimmed non-blank value, Escape or blur-with-blank cancels; blur-with-value commits. Used by New group (inserted at top of `#video-groups`), rename (✎ replaces the name), and the menu's "+ New group…" (creates then `moveVideo`).
- [ ] **Step 3: Render** — refactor the per-video section into `renderVideo(videoId, video)`. `renderList()` sorts videos as today, then: for each group sorted by `name.localeCompare`, a `<section class="folder">` with header (fold `▾/▸` via `setGroupFolded`, name + ` (count)`, ✎ rename, × delete via `deleteGroup`) and, unless folded, its videos (`groupOf(videoId) === gid`) in a `.folder-body`; then all videos with `groupOf === null`. Empty hint logic unchanged (videos count).
- [ ] **Step 4: Move menu** — each video header gets a `📁` button (`title="Move to group"`) between title and ×. Click toggles a single absolutely-positioned `.move-menu` under it listing groups (current one marked ✓), "No group", "+ New group…". Click outside or Escape closes it. Selecting calls `moveVideo` and `renderList()`. Only one menu open at a time.
- [ ] **Step 5: CSS** — `.folder` header bold with a light background, `.folder-body` indented ~10px; `.move-menu` white, bordered, shadow, z-index above list. Match existing button styles in `#sidebar-actions`.
- [ ] **Step 6: Verify manually:** create/rename/delete groups; move videos in/out; fold state survives reload; deleting a group keeps videos; Export file contains `groups` and `groupId`; import that file into a fresh profile restores groups; import an old v1 file still works; SPACE while typing a group name doesn't mark.
- [ ] **Step 7: Update README** Use section (groups, move menu, transcript download).
- [ ] **Step 8: Run** `node --test tests/` — Expected: all PASS.
- [ ] **Step 9: Commit** `git commit -m "feat: organise sidebar videos into groups"`

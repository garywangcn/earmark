# Groups (folders) + transcript download — design

## Intent
1. Download the **current video's** transcript as a readable `.txt` file.
2. Organise sidebar videos into user-created **groups**; videos not in a group
   stay listed as "ungrouped". Export/Import must carry groups and ungrouped
   videos.

## Goals / non-goals
- Goal: simple, reliable grouping with no data loss.
- Goal: old export files (no groups) still import; old localStorage state still loads.
- Non-goal: nested groups, drag-and-drop (possible later), downloading
  transcripts of non-current videos (rate limits — captions are only fetched
  for the current video).

## Approaches considered
- **A. "Move to…" dropdown per video** — chosen. Reliable, easy to test, works
  with any input device. Costs two clicks per move.
- B. Drag-and-drop — more natural, but fiddly in a scrolling sidebar and more
  code. Can be added later on top of A.

## Data model (store.js)
- `state.groups`: `{ [groupId]: { name, folded, createdAt } }` (initialised to
  `{}` when missing, like settings).
- `video.groupId`: optional; absent/unknown id ⇒ ungrouped.
- Store methods: `createGroup(name) → id`, `renameGroup(id, name)`,
  `deleteGroup(id)` (deletes the group and its videos; the UI asks to confirm
  first when the group has videos — changed 2026-12-29 at the user's request),
  `setGroupFolded(id, bool)`, `moveVideo(videoId, groupId|null)`.
- Group ids: `g` + timestamp/random string.

## Sidebar UI
- Top actions row: **+ New group**, Export, Import.
- New group / rename use an inline text input (no `prompt()` dialogs).
- Order: groups first (by name), each a foldable section with `▾/▸`, name,
  count, ✎ rename, × delete; inside, its videos rendered exactly as today
  (newest first). Then ungrouped videos.
- Each video header gains a 📁 button opening a small menu: list of groups,
  "No group", "+ New group…" (creates and moves in one step). Current group is
  marked.

## Export / Import
- Export payload adds `groups` (version stays compatible: `version: 2`).
  Videos keep their `groupId`, so ungrouped videos are simply those without one.
- Import: merge groups by id (new ids added; local names win for existing ids).
  A video's incoming `groupId` is applied only if the video is new locally or
  has no local group, and only if that group exists after the merge.
  Files without `groups` import as before (all incoming videos ungrouped).

## Transcript download
- Button **⬇ Transcript** in the controls row; disabled until the current
  video's snippets are available.
- File `<sanitised title>.txt`:
  ```
  <Title>
  https://www.youtube.com/watch?v=<id>
  Exported from EarMark on 2026-12-28

  0:00  First line of captions
        (translation line, if a translation is loaded)
  ★ 1:05  A line containing/next to a marked moment
  ```
- A line is starred when a mark falls within its replay window logic: the
  snippet is one of `findSnippetsInRange(snippets, mark − rewind, mark)`.
- Translation lines are included when translations are loaded **and** shown;
  matched by `findSnippet(translated, line.start)`.
- Formatting lives in a pure helper `formatTranscriptText(...)` in helpers.js,
  unit-tested.

## Left to the builder
Exact styling, menu positioning/closing behaviour, filename sanitising details.

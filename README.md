# EarMark

Practice listening with YouTube videos: bookmark moments with SPACE, click a
bookmark to replay from a few seconds before it. When a video has subtitles,
each bookmark also shows the line being spoken at that moment.

## Install (everything lives in the Chrome extension)

1. Open `chrome://extensions`, enable **Developer mode** (top right).
2. Click **Load unpacked** and choose this repo's `extension/` folder.
3. Click the **EarMark** toolbar icon — the full app opens in a tab, with
   automatic subtitles. No server, no dependencies.

**One-click from a video:** while watching any YouTube video in Chrome, click
the EarMark toolbar icon (or right-click the page/a video link → **Open in
EarMark**) and that video opens directly in EarMark, ready to mark. The
original tab's playback is paused so it doesn't keep playing in the
background. Clicking the icon anywhere else just opens the app.

The extension fetches captions from your own browser/IP, which is why it
works where server-side fetching doesn't (YouTube blocks datacenter IPs and
CORS blocks web pages). Each mark shows everything spoken in its replay
window — from (mark − rewind offset) to the mark itself.

## Optional: run as a website

```sh
python3 server.py    # serves extension/app at http://localhost:8787
```

The same app works as a plain website (also deployable with the included
`Dockerfile`, e.g. Cloud Run). With the extension installed, website pages on
`localhost`, `127.0.0.1`, and `*.run.app` get automatic subtitles too;
without it, marks show plain times.

Note: the extension app page and each website origin keep separate
localStorage — use **Export**/**Import** to move your lists between them.

## Use

1. Paste a YouTube URL and click **Load**.
2. While listening, press **SPACE** (or click **⏺ Mark**) to record the current time.
3. Click a timestamp in the left list to jump back to it minus the **rewind
   offset** (configurable, default 3 s). Click **×** to delete an entry.
4. The left sidebar lists every video you've watched or marked (newest first).
   Click a video's title to load it; click one of its timestamps to load the
   video and jump straight there. The ▾ button folds/unfolds each video's
   list; the × next to a title removes the video and all its timestamps.
   Everything is stored in your browser's localStorage.
5. **+ New group** (top of the sidebar) creates a group (folder). Use the 📁
   button on a video to move it into a group, back to "No group", or into a
   brand-new group. Groups are listed first, then ungrouped videos; ✎ renames
   a group, × deletes it together with its videos and their marks (you're asked to
   confirm first; an empty group is removed right away), ▾ folds it.
6. **⬇ Transcript** (under the player) downloads the current video's full
   transcript as a readable `.txt` file: one timestamped line per caption,
   lines around your marks flagged with ★, and the translation under each
   line when translations are shown. It's enabled once captions have loaded.
7. **Export** downloads all lists — including groups and which videos belong
   to them — as a JSON file; **Import** merges such a file back in (new videos
   and groups are added, timestamps are combined without duplicates, videos
   you already grouped stay where they are — useful for backup or moving to
   another browser). Older export files without groups still import.

Subtitle lines come from the video's captions (manual track preferred, else
auto-generated), shown up to two lines — hover an entry to see the full text.
Videos without captions show plain times.

Note: if you clicked inside the video itself, YouTube owns the keyboard for a
moment and SPACE toggles play/pause; the app reclaims focus on the next
play/pause, or just use the **⏺ Mark** button.

## Tests

```sh
node --test tests/*.test.js
```

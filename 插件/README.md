# ComfyUI Image Assistant (Tavo plugin)

A [Tavo](https://github.com/) plugin that turns image prompts written inside chat
messages into real ComfyUI images — without relying on regex-driven
generate-on-render.

The AI writes a marker like `image###1girl, standing in the rain###` into its
reply. The plugin picks the marker up **while the reply is still streaming**,
sends one generation request per prompt, and rewrites the marker into a plain
markdown image as soon as that image is ready.

```text
image###1girl, standing in the rain###
        ↓
![1girl, standing in the rain](https://your-bridge/images/abc.png)
```

Because the finished message no longer contains a marker, nothing re-triggers
generation on re-render — which is the failure mode this plugin exists to avoid.

## Features

- **Streaming prewarm** — markers are detected in the host DOM as the model
  types, so generation starts seconds before the message is saved.
- **Per-image writeback** — each image is written into the message the instant it
  finishes; a slow image never blocks the ones already done.
- **Request de-duplication** — prompt-level in-flight tracking, a shared URL
  cache across panel instances, and a server-side cache lookup before every
  generation. Switching chats or re-applying a lorebook does not regenerate.
- **Failure cooldown** — a prompt that fails is not retried for 10 minutes, so a
  dead backend cannot turn the scan timer into a request flood.
- **Gallery** — per-chat and all-chats views, favourites, paging, search, and a
  swipeable full-screen viewer. Capped at 5000 entries; favourites are never
  evicted.
- **Freeze / unfreeze** — rewrite markers to markdown images, or restore the
  original text from a per-message backup.
- **Manual generation** — prompt box, artist presets, workflow switching, and a
  read-only view of the active workflow's parameters.

## Requirements

- Tavo 0.92.1 or newer (the plugin runs entirely inside the html fragment; the
  host does not execute `entry.js` on this version).
- A **bridge server** exposing the endpoints below in front of your ComfyUI
  instance. The bridge is not part of this repository.

### Bridge API contract

| Method | Path | Body | Purpose |
| --- | --- | --- | --- |
| `GET` | `/api/health` | — | `{ ok, comfyOk, activeWorkflow: { id, name } }` |
| `POST` | `/api/tavo/lookup` | `{ prompts: string[] }` | Read-only cache probe. Returns `{ results: [{ prompt, cached, url }] }`. **Must never trigger generation.** |
| `POST` | `/api/tavo/generate` | `{ prompt, force: true }` | Generates and returns `{ ok, imageUrl }` (or `url` / `markdown`). |
| `GET` | `/api/tasks?limit=n` | — | Optional. Feeds the queue panel. |
| `POST` | `/api/tavo/set-workflow-node` | `{ nodeId, widgetIndex, value }` | Optional. Used by artist selection. |

`lookup` staying read-only is load-bearing: it is what makes de-duplication
survive a lost in-memory cache.

## Install

1. Zip the **contents** of `src/` (so that `manifest.json` sits at the archive
   root, not inside a `src/` folder):

   ```powershell
   Compress-Archive -Path src\* -DestinationPath comfyui-connector.zip
   ```

2. Install the zip in Tavo.
3. Open plugin settings and set **Bridge server URL** to your own bridge. The
   default `http://127.0.0.1:7861` points at the phone itself and only works if
   the bridge runs on-device.

## Usage

Have your lorebook / preset instruct the model to emit markers:

```text
image###<comma separated danbooru-style tags>###
```

Both `image###...###` and `image###...</image>` are recognised. The prompt is
kept in the markdown alt text so an image can be regenerated later.

Tap the 🎨 floating button to open the panel: gallery, manual generation, artist
presets, workflow parameters, and tools (freeze, restore, full rescan).

## Security notes

- The bridge endpoints are called **without authentication**. Anyone who can
  reach your bridge URL can spend your GPU time and enumerate generated images.
  Put it behind auth or keep it off the public internet.
- Prompt text is sent to whatever host `serverUrl` points at. Verify the value
  before pasting someone else's address.
- URLs returned by the bridge are validated (`http(s)` only, no quotes / angle
  brackets / control characters) before being written into a message or the
  gallery.

## Repository layout

```text
src/
  manifest.json          plugin manifest
  entry.js               intentionally inert on Tavo 0.92.1 (see the file)
  ui/panel.html          the whole plugin: UI + generation pipeline
  data/wordbank-meta.json
docs/
  ARCHITECTURE.md        how the pipeline fits together
CHANGELOG.md
```

Everything lives in `ui/panel.html` because Tavo 0.92.1 only executes the html
fragment. `entry.js` is kept as a documented no-op so the pipeline never runs
twice.

## License

MIT — see [LICENSE](LICENSE).

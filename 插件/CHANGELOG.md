# Changelog

## 6.9.44

- **Per-image writeback.** Each image is written into the message as soon as it
  finishes instead of waiting for every prompt in the message to resolve. One
  slow image no longer holds up the ones already generated.
- **Server cache probe before generating.** `generateGuarded` now calls
  `lookupFrozenUrls` first, so a lost in-memory cache (chat switch, lorebook
  re-apply, WebView context teardown) no longer causes a regeneration.

## 6.9.43

Bug fixes found in a full audit — all caused by treating the async `tavo.get()`
as synchronous:

- Auto-freeze toggle could not be turned off (the check always saw a truthy
  Promise). Now backed by a cached flag refreshed every 10s.
- Failure cooldown never applied, so a failed prompt was retried by the 2s timer
  forever. Now an in-memory map shared across panel instances.
- "Restore freeze" always reported nothing to restore. Now awaits the backup read.
- Settings gear on the main screen did nothing (rendered `#comfy-settings-btn`,
  bound `#comfy-settings`).
- Startup gallery trim was a no-op (`GALLERY_MAX` read before its declaration).
- `runtimeVersion` was stuck at `6.9.21`.
- Removed a `tovastorage` typo and an implicit-global assignment in the viewer
  swipe handler.

## 6.9.42

- Streaming prewarm rewritten to read the host DOM (`.tav-bubble-content-body`)
  instead of `tavo.message.find`. The host saves an assistant message in one
  shot, so polling the store could never see a marker before the reply was
  final. Confirmed by instrumentation: the first closed marker is visible in the
  DOM ~4.4s before the reply stops growing.
- Removed the temporary DOM diagnostics used to establish that structure.

## 6.9.36

- `genInflight` stores timestamps instead of `true`, expiring after
  `genTimeout + 30s`. Previously, tearing down the instance that owned an
  in-flight generation wedged that prompt permanently.
- De-duplication tables switched to `Object.create(null)`.

## 6.9.35

- `genInflight` / `genUrlCache` moved onto `window.top` so they survive panel
  remounts. Chat switches used to reset the closure-local tables and regenerate.
- Timers became a global singleton; remounting no longer stacks scan timers.
- Added a 400-entry cap on the URL cache.

## 6.9.34

- Removed the per-round batch limit; every marker in a message is dispatched at
  once, with prompt-level in-flight de-duplication instead of throttling.

## 6.9.33

- Generated URLs validated (`http(s)` only, no quotes / angle brackets / control
  characters) before entering a message or the gallery; gallery `src` escaped.
- Failure-cooldown keys prefixed to avoid colliding with `Object.prototype` keys.

## 6.9.32

- **Generation moved out of the regex render path.** Previously `image###...###`
  was rendered as an `<img>` pointing at a generate-on-miss endpoint, so every
  re-render restarted generation — the original "one prompt, a hundred requests"
  bug. The plugin now generates once and rewrites the marker to a plain markdown
  image, which nothing re-triggers.
- `entry.js` emptied so the pipeline cannot run twice.

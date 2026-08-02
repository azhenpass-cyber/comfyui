# Architecture

Everything runs inside `ui/panel.html`. Tavo 0.92.1 loads the html fragment into
the host page but does **not** execute `entry.js`, so the fragment's single
`<script>` block is the whole plugin. `entry.js` is deliberately inert — if a
future host version starts executing it, it must stay inert, otherwise the
generation pipeline would run twice and double every request.

## Generation pipeline

```text
AI streams a reply
        │
        ├─ MutationObserver on hostDoc.body (childList/subtree/characterData)
        │     └─ grabHostChatText()          read .tav-bubble-content-body text
        │           └─ findFreezeMarkers()   match image###...### (must be closed)
        │                 └─ generateGuarded(prompt)
        │
        └─ message is saved by the host
              └─ autoFreezeScanOnce()  (2s timer)
                    ├─ lookupFrozenUrls(prompts)     server cache, read-only
                    ├─ genUrlCache hits               prewarm results
                    ├─ buildReplacePlan + applyFreeze early writeback
                    └─ generateGuarded(...) per missing prompt
                          └─ on resolve: buildReplacePlan → applyFreeze → gallery
```

Two entry points, one funnel. Both go through `generateGuarded`, which is where
de-duplication lives.

### Why the DOM, not the database

The host writes an assistant message to its store **in one shot** when the reply
finishes — there is no incrementally-growing row to poll. Measured on a real
generation: the message appeared at once with its full 3134 characters. The
streaming text only exists in the host DOM, so DOM observation is the only way to
see a marker before the message is final.

Measured lead time on a 6-marker reply: the first closed marker became visible
in the DOM ~4.4s before the reply stopped growing.

### `generateGuarded`

```text
genUrlCache hit?            → return cached URL
another request in flight?  → poll the cache until it lands (bounded by genTimeout)
otherwise                   → mark in-flight
                              ├─ lookupFrozenUrls([prompt])   server already has it?
                              │     └─ yes → cache + return, no generation
                              └─ no  → POST /api/tavo/generate
```

The `isInflight` → `markInflight` pair contains no `await`, so on a single JS
thread it is atomic: the streaming path and the scan path cannot both start the
same prompt.

## De-duplication layers

| Layer | Scope | Beats |
| --- | --- | --- |
| Marker replacement | Message text | Re-render regenerating the same image forever |
| `autoGenProcessing[msgId]` | One scan pass | The 2s timer re-entering a message still being handled |
| `genInflight` (timestamps, on `window.top`) | Across panel instances | Chat switches / UI rebuilds resetting a closure-local table |
| `genUrlCache` (on `window.top`, 400-entry cap) | Across panel instances | Re-requesting a prompt already generated this session |
| `lookupFrozenUrls` before generating | Server-side | A lost in-memory cache after a full context teardown |
| `genFailMap` (10 min cooldown) | Across panel instances | A dead backend turning the timer into a request flood |

`genInflight` stores timestamps rather than `true`: if the instance that started
a generation is torn down mid-flight, `clearInflight` never runs, so the entry
expires after `genTimeout + 30s` instead of wedging that prompt permanently.

## Timers

`startAutoFreeze()` owns every timer and is idempotent — it clears the previous
instance's timers off `window.top` before creating new ones, so remounting the
panel never doubles the scan rate.

| Timer | Interval | Job |
| --- | --- | --- |
| `__comfyFreezeTimer` | 2s | `autoFreezeScanOnce` — scan last 5 assistant messages |
| `__comfyStreamTimer` | 400ms | `streamPrewarmOnce` — DOM prewarm + saved-message fallback |
| `__comfyFlagTimer` | 10s | refresh the cached auto-freeze flag |
| `__comfyStreamObserver` | event | MutationObserver, 120ms debounce |

## Async host API

`tavo.get()` returns a Promise. Treating it as synchronous silently yields a
Promise object, which is truthy — the bug class that once made the auto-freeze
toggle unclosable and the failure cooldown a no-op. Read it with `await`, or
mirror it into a cached value refreshed on a timer (`refreshAutoFreezeFlag`).

## Writeback

`applyFreeze` backs the original text up to a message-scoped variable
(`comfy_freeze_backup`) before rewriting, which is what makes "restore" possible.
Writeback happens per image: `buildReplacePlan` produces a plan for whatever URLs
are known right now, and `msgContent` is advanced to the result so the next image
edits the already-updated text.

## Known gaps

Carried over from earlier versions, still unwired:

- Character lock stores state that `doGen` never reads.
- `nsfwLevel` is displayed and persisted but not sent in the request body.
- Artist filters `fav` / `unique` render buttons; only `hot` sorts.
- `showPresets` is never set true, so saved custom templates have no UI entry.
- Chat message images have no click handler (no tap-to-enlarge outside the panel).

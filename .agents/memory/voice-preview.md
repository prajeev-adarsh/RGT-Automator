---
name: Voice preview (audition before selecting)
description: How in-browser voice auditioning works in rgt-automator and its fundamental limitation
---

# Voice preview

RGT-Automator lets the user audition each voice (and the layered final mix) before
choosing it, using `smplr` (General MIDI soundfont) in the browser.

## Fundamental limitation (tell the user)
Previews are **General MIDI approximations**, NOT the real Yamaha PSR-SX900 samples.
We do not have the SX900 sample set, and the .rgt format references voices by
ID/name, not embedded audio. So a preview only conveys the rough *category* of a
voice (piano-ish, strings-ish, brass-ish), never its exact timbre. The voice still
loads correctly on the keyboard — the preview is just an audible hint.

## How category is resolved
- Catalog voices carry a real category string → `normalizeCategory`.
- Template-palette voices carry NO category → `inferCategory` keyword-matches the
  voice name. Known GM categories: Piano, E.Piano, Organ, Strings, Brass, Sax,
  Guitar, Synth Lead, Synth Pad.

## Cancellation model (why it's built this way)
**Why:** a slow instrument load that resolves after the user stops/closes must not
schedule audio, and rapid consecutive previews must not overlap.
**How to apply:** there is a monotonic `requestToken`. `stopPreview()` increments it
first (invalidating any in-flight request). `previewVoice`/`previewLayers` call
`stopPreview()` then capture the post-increment token, and bail (`return false`)
after each await if `token !== requestToken`. UI "playing" indicators are only set
when the preview resolved `true`, and a `subscribeStop` pub/sub clears stale
indicators across controls. Keep this generation design — don't refactor it away.

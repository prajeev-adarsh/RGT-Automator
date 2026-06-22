---
name: Song-to-Bank voice matching
description: Why the Song-to-Bank engine's recommended voices must be matched to a bank by instrument family, not raw text.
---

The Song-to-Bank flow has TWO different voice-name namespaces that do not share a naming convention:

- The recommendation engine (`artifacts/api-server/src/lib/rgt.ts`) emits real Yamaha PSR-SX900 voice names from `yamaha_catalog.json` (e.g. "Stage E.Piano", "Power Brass", "Cool! Distortion Lead").
- The loaded .rgt bank's palette — including the bundled `default_template.rgt` — stores whatever names that bank actually contains (e.g. "SuitcaseHard", "80sStackBrass", "StageLead").

These rarely match by text. The client then maps recommended → bank voice in `Dashboard.tsx`.

**Why:** Matching by raw string similarity alone (longest-common-substring) picks the wrong *instrument* — e.g. "Stage E.Piano" matched "StageLead" because both contain "stage", turning an e-piano into a lead. To a keyboardist this looks like "Song-to-Bank isn't identifying the right tones." The real fix is to classify both names into an instrument family (piano/epiano/organ/guitar/brass/strings/pad/lead/...) via `voiceCategory()` and have `nearestVoice()` strongly prefer a same-family bank voice, with order exact > substring > same-category > LCS.

**How to apply:** If Song-to-Bank produces wrong-sounding banks, look at the matcher in `Dashboard.tsx`, not the audio analysis. The category keyword rules are ordered and the first match wins (epiano must come before piano, etc.). Changing the bundled default template's voice names would also help, but category matching fixes arbitrary user banks too. The matcher is only used by `applyDefaultSlotVoices` (Song-to-Bank); BankEditor uses manual user selection and is unaffected.

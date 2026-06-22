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

**Real banks have badly misspelled / abbreviated voice names:** user-exported PSR-SX900 banks contain names like "CULCUTTI HAMOIUM" (Calcutta Harmonium), "KARMA BENJO" (banjo), "WODEN SANTOOR", "Hackbrett1". The keyword classifier must include spelling variants (e.g. "hamoium"/"hamonium"/"harmoni" for harmonium, "benjo" for banjo) or these voices fall to the `other` category and get ignored by Song-to-Bank. Folk struck/plucked strings (dulcimer, hackbrett, cimbalom, mandolin, banjo) are folded into strings/guitar so they're usable for Indian/classical textures.

**Indian instruments / non-Western songs (Telugu etc.):** The audio analyzer cannot detect *which* instruments are in a recording (only energy/brightness/tempo/key), and there is intentionally NO UI "mode" toggle. Support is purely in the matcher: `voiceCategory()` folds Indian instruments into the nearest Western family (sitar/veena/sarod→guitar, sarangi/dilruba/esraj/santoor→strings, bansuri/shehnai/nadaswaram→wind, harmonium→organ, tanpura/drone→pad, tabla/dholak→`percussion`), and `VOICE_CATEGORY_AFFINITY` lets a Western recommendation fall back to a related family (+1000, below same-category's +2000) so it lands on an Indian voice when the bank has one. `percussion` is in no recommendation or affinity list, so tabla-type voices never land on a melodic R1/R2/L slot. The built-in default bank has NO Indian voices, so this only takes effect once a bank containing them is loaded.

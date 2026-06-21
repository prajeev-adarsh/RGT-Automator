---
name: Compose request caps
description: What each array cap on the /template/compose request body means, so a future change doesn't conflate them.
---

The compose endpoint (`/api/template/compose`) validates three separate arrays, each with its own cap. They are NOT the same number and must not be conflated:

- `sources` = how many loaded banks the user is combining voices from. Cap = 32. The real backstop is the 2 MB express body limit + per-bank base64 `maxLength` (700000) + the parser's decoded-byte guard, so 32 is a generous app-level limit, not the security boundary.
- `assignments` = per-slot edits to the composed bank. Cap = 8, because a PSR-SX900 Registration Bank has exactly 8 registration slots/buttons.
- `assignments[].parts` = which keyboard parts a slot overrides. Cap = 4 (R1/R2/R3/L).

**Why:** A security-hardening pass once set `sources` to `maxItems: 8` by mistakenly reusing the "8 registration slots" number. That broke compose the moment a user loaded a 9th bank (Bank Editor sends every loaded bank). The fix raised `sources` to 32 and left `assignments`/`parts` alone.

**How to apply:** Any change to these caps must be made in BOTH `lib/api-spec/openapi.yaml` and the generated validator `lib/api-zod/src/generated/api.ts` (the generated file is hand-kept in sync here, not always regenerated). When touching `sources`, remember it scales with loaded banks, not slots — keep it well under what 2 MB of base64 banks would allow. The Bank Editor also trims `sources` to only banks an assignment references, so the cap is rarely hit in normal use.

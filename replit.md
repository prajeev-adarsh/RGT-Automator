# RGT-Automator

A web tool for live keyboardists on Yamaha arranger workstations (PSR-SX, Genos): upload an audio file, have its structure mapped onto a 4-button Yamaha Registration configuration, edit the right-hand voices, and export the result as a `song_data.rgt` file.

## Run & Operate

- `pnpm --filter @workspace/api-server run dev` — run the API server (port 5000)
- `pnpm run typecheck` — full typecheck across all packages
- `pnpm run build` — typecheck + build all packages
- `pnpm --filter @workspace/api-spec run codegen` — regenerate API hooks and Zod schemas from the OpenAPI spec
- `pnpm --filter @workspace/db run push` — push DB schema changes (dev only)
- Required env: `DATABASE_URL` — Postgres connection string

## Stack

- pnpm workspaces, Node.js 24, TypeScript 5.9
- API: Express 5
- DB: PostgreSQL + Drizzle ORM
- Validation: Zod (`zod/v4`), `drizzle-zod`
- API codegen: Orval (from OpenAPI spec)
- Build: esbuild (CJS bundle)

## Where things live

- Frontend (single page): `artifacts/rgt-automator/src/pages/Dashboard.tsx` — upload, processing, the 4 registration cards, and export.
- API contract (source of truth): `lib/api-spec/openapi.yaml` — run codegen after any change.
- Backend routes: `artifacts/api-server/src/routes/rgt/index.ts` (`GET /api/catalog`, `POST /api/process`).
- Mapping logic: `artifacts/api-server/src/lib/rgt.ts`.
- Audio analysis (browser-side DSP): `artifacts/rgt-automator/src/lib/audioAnalysis.ts`.
- Static data: `artifacts/api-server/src/data/yamaha_catalog.json` (voices + styles).

## Architecture decisions

- Audio analysis is real and runs in the browser via the Web Audio API (`audioAnalysis.ts`): it decodes the uploaded file and measures tempo (spectral-flux autocorrelation), key/mode (chroma + Krumhansl-Schmuckler profiles), and a 4-section structure (DP segmentation minimizing energy SSE) with per-section energy/brightness/dynamics normalized 0–100. Always emits exactly 4 sections.
- The backend (`rgt.ts`) maps those measured features → Yamaha styles/voices/effects/variations, so different songs produce different registrations. Section role labels (Intro/Verse/Chorus/Solo) are heuristic, assigned by each section's energy rank — not true semantic detection.
- `/process` takes the full `AudioAnalysis` JSON (computed client-side); no audio bytes are uploaded to the server.
- `.rgt` export is structured JSON (built client-side from current card state) with the filename forced to `song_data.rgt` — not a real Yamaha binary.
- No database/persistence; all editable state lives in browser session.

## Product

- Upload an audio file (drag-and-drop or browse), see a brief processing state, then review a 4-button Yamaha Registration layout.
- Each button card shows section name, mapped Style + variation (A-D), right-hand voice, and effects/DSP.
- The right-hand voice per card is editable via a dropdown sourced from the Yamaha catalog; cards update live.
- Export the current configuration as `song_data.rgt`.

## User preferences

_Populate as you build — explicit user instructions worth remembering across sessions._

## Gotchas

_Populate as you build — sharp edges, "always run X before Y" rules._

## Pointers

- See the `pnpm-workspace` skill for workspace structure, TypeScript setup, and package details

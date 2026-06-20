---
name: Frontend API type imports
description: Where generated request/response TYPES live for frontend vs backend in this monorepo.
---

Frontend (artifacts/*/web) must import generated request/response TYPES from
`@workspace/api-client-react` — orval emits them in `generated/api.schemas.ts`,
re-exported from the package index (e.g. `import type { TemplateParseResponse }`).

**Why:** `@workspace/api-zod` is a backend-only dependency and is NOT listed in the
web artifact's package.json, so importing types from it fails typechecking with
"Cannot find module '@workspace/api-zod'". The zod *validators* (PascalCase consts
like `ParseTemplateBody`, `ProcessAudioBody`) live in api-zod and are for the
api-server only.

**How to apply:** In api-server route handlers use `@workspace/api-zod` consts for
`.safeParse`/`.parse`. In React code use hooks + types from
`@workspace/api-client-react` only.

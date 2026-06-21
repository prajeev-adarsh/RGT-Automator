---
name: TS project-reference stale build cache
description: Why the frontend typecheck reports "no exported member" from the generated API client after codegen, and how to fix it
---

# Stale TypeScript project-reference build cache

After regenerating the API client (orval) with new operations, the frontend
(`artifacts/rgt-automator`) typecheck can fail with errors like
`Module '"@workspace/api-client-react"' has no exported member 'getDefaultTemplate'`
even though the symbol clearly exists in `lib/api-client-react/src/generated/`.

**Why:** the frontend `tsconfig.json` declares a TS project `references` entry to
`lib/api-client-react`. With project references, tsc consumes the *referenced
project's emitted declarations / `.tsbuildinfo`*, not its live source. If the lib's
incremental build cache is stale (thinks nothing changed), the new exports are never
re-emitted, so the consumer can't see them. This recurred across several task merges
because each agent only re-ran `orval` (which fixes the source) but not a forced
declaration rebuild.

**How to apply:** force a clean rebuild of the lib project references, then re-run the
consumer typecheck:
- `npx tsc --build --force` (rebuilds all referenced projects, bypassing the stale cache)
- then `pnpm --filter @workspace/rgt-automator run typecheck` should pass.
Re-running `orval` alone is NOT enough when the symbol exists in source but the
consumer still can't resolve it — the fix is the forced `tsc --build`.
